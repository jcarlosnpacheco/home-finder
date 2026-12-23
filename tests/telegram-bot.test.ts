import path from "node:path";
import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import { createTelegramBot, type TelegramBotDeps } from "../src/bot/telegram.js";
import { evaluateListing } from "../src/calculator/mortgage.js";
import { loadAppConfig } from "../src/config/env.js";
import { loadRegionsConfig } from "../src/config/regions.js";
import { HomeFinderRepository } from "../src/db/repository.js";
import { openDatabase } from "../src/db/schema.js";
import { RedfinClient } from "../src/redfin/client.js";
import { MonitorService } from "../src/scheduler/poller.js";

interface RecordedApiCall {
  method: string;
  payload: Record<string, unknown>;
}

const TEST_BOT_INFO = {
  id: 999999,
  is_bot: true,
  first_name: "HomeFinderTestBot",
  username: "home_finder_test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
} as NonNullable<TelegramBotDeps["botInfo"]>;

function makeCommandUpdate(updateId: number, chatId: number, command: string): Update {
  return {
    update_id: updateId,
    message: {
      message_id: updateId * 10,
      date: 1768478400,
      chat: {
        id: chatId,
        type: "private",
        first_name: "Tester",
      },
      from: {
        id: chatId,
        is_bot: false,
        first_name: "Tester",
      },
      text: command,
      entities: [
        {
          offset: 0,
          length: command.length,
          type: "bot_command",
        },
      ],
    },
  };
}

function makeCallbackUpdate(
  updateId: number,
  chatId: number,
  messageId: number,
  data: string,
): Update {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      from: {
        id: chatId,
        is_bot: false,
        first_name: "Tester",
      },
      chat_instance: "test-chat-instance",
      data,
      message: {
        message_id: messageId,
        date: 1768478400,
        chat: {
          id: chatId,
          type: "private",
          first_name: "Tester",
        },
        text: "Previous message",
      },
    },
  };
}

function setupBotHarness() {
  const db = openDatabase(":memory:");
  const repo = new HomeFinderRepository(db);
  const { regions } = loadRegionsConfig(
    path.resolve("/workspace/config/regions.json"),
  );
  repo.syncRegions(regions);

  const config = loadAppConfig({
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN",
    TELEGRAM_CHAT_ID: "777888",
    DB_PATH: ":memory:",
    POLL_INTERVAL_MINUTES: "45",
    TIMEZONE: "America/New_York",
    POLL_START_HOUR: "8",
    POLL_END_HOUR: "21",
    PORT: "3000",
    MCP_AUTH_TOKEN: "test-secret",
    REDFIN_USE_MOCKS: "true",
  });

  const redfinClient = new RedfinClient({ useMocks: true });
  const monitor = new MonitorService({
    repo,
    regions,
    redfinClient,
    timezone: config.timezone,
    pollStartHour: config.pollStartHour,
    pollEndHour: config.pollEndHour,
    pollIntervalMinutes: config.pollIntervalMinutes,
    regionDelayMs: 0,
    sleepFn: async () => {},
  });

  const controller = createTelegramBot({
    token: config.telegramBotToken,
    chatId: config.telegramChatId,
    repo,
    regions,
    monitor,
    config,
    botInfo: TEST_BOT_INFO,
  });

  const calls: RecordedApiCall[] = [];
  let nextMessageId = 100;

  controller.bot.api.config.use(async (_prev, method, payload) => {
    const recordPayload = payload as unknown as Record<string, unknown>;
    calls.push({ method, payload: recordPayload });

    if (method === "answerCallbackQuery") {
      return { ok: true, result: true } as never;
    }

    if (method === "sendMessage" || method === "editMessageText") {
      const chatIdRaw = Number(recordPayload.chat_id ?? 777888);
      const messageId =
        method === "editMessageText"
          ? Number(recordPayload.message_id ?? 100)
          : nextMessageId++;

      return {
        ok: true,
        result: {
          message_id: messageId,
          date: 1768478400,
          chat: {
            id: chatIdRaw,
            type: "private",
          },
          text: String(recordPayload.text ?? ""),
        },
      } as never;
    }

    return { ok: true, result: true } as never;
  });

  return { db, repo, regions, redfinClient, monitor, controller, calls };
}

describe("Telegram Bot Commands, Inline Callbacks, and Alerts", () => {
  it("handles /start, /filtros, /regioes, /status, and /buscar commands without network calls", async () => {
    const { db, controller, calls } = setupBotHarness();
    const chatId = 777888;

    try {
      await controller.bot.handleUpdate(makeCommandUpdate(1, chatId, "/start"));
      expect(calls).toHaveLength(1);
      expect(calls[0]?.method).toBe("sendMessage");
      expect(String(calls[0]?.payload.text)).toContain("Home Finder Bot");

      await controller.bot.handleUpdate(makeCommandUpdate(2, chatId, "/filtros"));
      expect(calls).toHaveLength(2);
      expect(String(calls[1]?.payload.text)).toContain("Filtros Atuais");
      expect(calls[1]?.payload.reply_markup).toBeDefined();

      await controller.bot.handleUpdate(makeCommandUpdate(3, chatId, "/regioes"));
      expect(calls).toHaveLength(3);
      expect(String(calls[2]?.payload.text)).toContain("Regiões Monitoradas");
      expect(calls[2]?.payload.reply_markup).toBeDefined();

      await controller.bot.handleUpdate(makeCommandUpdate(4, chatId, "/status"));
      expect(calls).toHaveLength(4);
      expect(String(calls[3]?.payload.text)).toContain("Status do Monitor");

      await controller.bot.handleUpdate(makeCommandUpdate(5, chatId, "/buscar"));
      expect(calls).toHaveLength(5);
      expect(String(calls[4]?.payload.text)).toContain("Busca concluída:");
      expect(String(calls[4]?.payload.text)).toContain("12 imóveis analisados");
    } finally {
      db.close();
    }
  });

  it("updates DB state for every inline filter, region, pause, and search_now callback", async () => {
    const { db, repo, controller, calls } = setupBotHarness();
    const chatId = 777888;
    const msgId = 55;

    try {
      await controller.bot.handleUpdate(
        makeCallbackUpdate(10, chatId, msgId, "filter:max_monthly:2800"),
      );
      expect(repo.getFilters().maxMonthlyPayment).toBe(2800);

      await controller.bot.handleUpdate(
        makeCallbackUpdate(101, chatId, msgId, "filter:max_monthly:3800"),
      );
      expect(repo.getFilters().maxMonthlyPayment).toBe(3800);

      await controller.bot.handleUpdate(
        makeCallbackUpdate(11, chatId, msgId, "filter:rate:6.75"),
      );
      expect(repo.getFilters().interestRate).toBe(6.75);

      await controller.bot.handleUpdate(
        makeCallbackUpdate(111, chatId, msgId, "filter:rate:null"),
      );
      expect(repo.getFilters().interestRate).toBeNull();

      await controller.bot.handleUpdate(
        makeCallbackUpdate(112, chatId, msgId, "menu:start"),
      );
      await controller.bot.handleUpdate(
        makeCallbackUpdate(113, chatId, msgId, "menu:filtros"),
      );

      await controller.bot.handleUpdate(
        makeCallbackUpdate(12, chatId, msgId, "filter:loan:conventional"),
      );
      expect(repo.getFilters().loanType).toBe("conventional");

      await controller.bot.handleUpdate(
        makeCallbackUpdate(13, chatId, msgId, "filter:max_hoa:150"),
      );
      expect(repo.getFilters().maxHoa).toBe(150);

      await controller.bot.handleUpdate(
        makeCallbackUpdate(14, chatId, msgId, "filter:max_hoa:null"),
      );
      expect(repo.getFilters().maxHoa).toBeNull();

      await controller.bot.handleUpdate(
        makeCallbackUpdate(15, chatId, msgId, "filter:min_year:2020"),
      );
      expect(repo.getFilters().minYearBuilt).toBe(2020);

      expect(repo.isRegionEnabled("ocoee")).toBe(true);
      await controller.bot.handleUpdate(
        makeCallbackUpdate(16, chatId, msgId, "region:toggle:ocoee"),
      );
      expect(repo.isRegionEnabled("ocoee")).toBe(false);

      expect(repo.getFilters().paused).toBe(false);
      await controller.bot.handleUpdate(
        makeCallbackUpdate(17, chatId, msgId, "bot:toggle_pause"),
      );
      expect(repo.getFilters().paused).toBe(true);

      const callsBeforeSearchNow = calls.length;
      await controller.bot.handleUpdate(
        makeCallbackUpdate(18, chatId, msgId, "bot:search_now"),
      );
      const searchCalls = calls.slice(callsBeforeSearchNow);
      expect(searchCalls.map((c) => c.method)).toEqual([
        "answerCallbackQuery",
        "sendMessage",
      ]);
      expect(String(searchCalls[1]?.payload.text)).toContain("Busca concluída:");

      const editCalls = calls.filter((c) => c.method === "editMessageText");
      expect(editCalls).toHaveLength(12);
    } finally {
      db.close();
    }
  });

  it("formats sendListingAlert with house details, 5.25% & 6.75% payments, Redfin, Zillow, and WhatsApp URLs", async () => {
    const { db, repo, regions, redfinClient, controller, calls } =
      setupBotHarness();

    try {
      const region = regions.find((r) => r.id === "clermont-minneola")!;
      const listings = await redfinClient.fetchRegionListings(region);
      const listing = listings[0]!;
      const filters = repo.getFilters();
      const evaluation = evaluateListing(listing, region, filters);

      await controller.sendListingAlert({
        evaluation,
        alertKind: "new",
        priceDropAmount: null,
        previousPrice: null,
      });

      expect(calls).toHaveLength(1);
      const call = calls[0]!;
      expect(call.method).toBe("sendMessage");
      expect(call.payload.chat_id).toBe("777888");
      expect(call.payload.parse_mode).toBe("HTML");

      const html = String(call.payload.text);
      expect(html).toContain(listing.address);
      expect(html).toContain(region.county);
      expect(html).toContain("$389,000");
      expect(html).toContain("5.25%");
      expect(html).toContain("6.75%");

      const replyMarkup = call.payload.reply_markup as {
        inline_keyboard: Array<Array<{ text: string; url?: string }>>;
      };
      const buttons = replyMarkup.inline_keyboard.flat();
      const urls = buttons.map((b) => b.url);

      expect(urls).toContain(listing.redfinUrl);
      expect(urls).toContain(listing.zillowUrl);
      const waUrl = urls.find((u) => u?.startsWith("https://wa.me/?text="));
      expect(waUrl).toBeDefined();
      expect(decodeURIComponent(waUrl!)).toContain(listing.address);
      expect(decodeURIComponent(waUrl!)).toContain("5.25%");
      expect(decodeURIComponent(waUrl!)).toContain("6.75%");
    } finally {
      db.close();
    }
  });
});
