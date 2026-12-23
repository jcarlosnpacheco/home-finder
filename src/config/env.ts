import dotenv from "dotenv";

export interface AppConfig {
  telegramBotToken: string;
  telegramChatId: string;
  dbPath: string;
  pollIntervalMinutes: number;
  timezone: string;
  pollStartHour: number;
  pollEndHour: number;
  port: number;
  mcpAuthToken: string;
  redfinUseMocks: boolean;
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return parsed;
}

function parseHour(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
    return fallback;
  }
  return parsed;
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

export function loadAppConfig(env?: NodeJS.ProcessEnv): AppConfig {
  if (!env) {
    dotenv.config();
  }
  const source = env ?? process.env;

  return {
    telegramBotToken: source.TELEGRAM_BOT_TOKEN ?? "",
    telegramChatId: source.TELEGRAM_CHAT_ID ?? "",
    dbPath: source.DB_PATH || "./data/bot.sqlite",
    pollIntervalMinutes: parsePositiveNumber(source.POLL_INTERVAL_MINUTES, 45),
    timezone: source.TIMEZONE || "America/New_York",
    pollStartHour: parseHour(source.POLL_START_HOUR, 8),
    pollEndHour: parseHour(source.POLL_END_HOUR, 21),
    port: parsePort(source.PORT, 3000),
    mcpAuthToken: source.MCP_AUTH_TOKEN ?? "",
    redfinUseMocks: (source.REDFIN_USE_MOCKS ?? "false").trim().toLowerCase() === "true",
  };
}
