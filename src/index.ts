import {
  createTelegramBot,
  TELEGRAM_BOT_COMMANDS,
  type TelegramBotController,
} from "./bot/telegram.js";
import { loadAppConfig } from "./config/env.js";
import { loadRegionsConfig } from "./config/regions.js";
import { HomeFinderRepository } from "./db/repository.js";
import { openDatabase } from "./db/schema.js";
import { RedfinClient } from "./redfin/client.js";
import {
  MonitorService,
  type AlertDispatchPayload,
} from "./scheduler/poller.js";
import { createHttpApp } from "./server/app.js";

async function main(): Promise<void> {
  const startedAt = Date.now();
  const config = loadAppConfig();
  const { regions } = loadRegionsConfig();

  const db = openDatabase(config.dbPath);
  const repo = new HomeFinderRepository(db);
  repo.syncRegions(regions);

  const redfinClient = new RedfinClient({
    useMocks: config.redfinUseMocks,
  });

  let telegramController: TelegramBotController | null = null;

  const monitor = new MonitorService({
    repo,
    regions,
    redfinClient,
    timezone: config.timezone,
    pollStartHour: config.pollStartHour,
    pollEndHour: config.pollEndHour,
    pollIntervalMinutes: config.pollIntervalMinutes,
    onAlert: async (alert: AlertDispatchPayload) => {
      if (telegramController) {
        await telegramController.sendListingAlert(alert);
      }
    },
    onPersistentBlock: async (error, consecutiveBlocks) => {
      if (telegramController) {
        await telegramController.sendSystemAlert(
          `⚠️ Alerta de bloqueio persistente no Redfin (${consecutiveBlocks} ciclos consecutivos).\nRegião: ${error.regionId}\nErro: ${error.message}`
        );
      }
    },
  });

  if (config.telegramBotToken.trim().length > 0) {
    telegramController = createTelegramBot({
      token: config.telegramBotToken,
      chatId: config.telegramChatId,
      repo,
      regions,
      monitor,
      config,
    });
  } else {
    console.warn(
      "TELEGRAM_BOT_TOKEN not configured; Telegram bot polling and alerts are disabled."
    );
  }

  const app = createHttpApp({
    config,
    repo,
    regions,
    redfinClient,
    startedAt,
  });

  const server = app.listen(config.port, () => {
    console.log(`HTTP/MCP server listening on port ${config.port}`);
  });

  monitor.start();
  console.log(
    `Monitor scheduler started (interval=${config.pollIntervalMinutes}m, window=${config.pollStartHour}:00-${config.pollEndHour}:00 ${config.timezone})`
  );

  if (telegramController) {
    void telegramController.bot.api
      .setMyCommands(TELEGRAM_BOT_COMMANDS)
      .catch((err) => {
        console.warn("Failed to register Telegram bot commands menu:", err);
      });

    void telegramController.bot
      .start({
        onStart: (botInfo) => {
          console.log(`Telegram bot started as @${botInfo.username ?? botInfo.id}`);
        },
      })
      .catch((err) => {
        console.error("Telegram bot polling stopped with error:", err);
      });
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);

    monitor.stop();

    if (telegramController) {
      try {
        await telegramController.bot.stop();
      } catch (err) {
        console.error("Error stopping Telegram bot:", err);
      }
    }

    await new Promise<void>((resolve) => {
      server.close((err) => {
        if (err) {
          console.error("Error closing HTTP server:", err);
        }
        resolve();
      });
    });

    db.close();
    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
