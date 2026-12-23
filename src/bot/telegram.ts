import { Bot, GrammyError, type BotConfig, type Context } from "grammy";
import { formatUsd } from "../calculator/mortgage.js";
import type { AppConfig } from "../config/env.js";
import type { HomeFinderRepository } from "../db/repository.js";
import type {
  AlertDispatchPayload,
  MonitorService,
  PollCycleResult,
} from "../scheduler/poller.js";
import type { LoanType, RegionConfig } from "../types.js";
import {
  buildFiltersKeyboard,
  buildListingAlertKeyboard,
  buildMainMenuKeyboard,
  buildRegionsKeyboard,
  escapeHtml,
  formatFiltersText,
  formatListingAlertText,
  formatRegionsText,
  formatStatusText,
} from "./formatter.js";

export const TELEGRAM_BOT_COMMANDS = [
  { command: "start", description: "Menu principal e atalhos" },
  { command: "filtros", description: "Ajustar teto mensal, taxa, HOA e ano" },
  { command: "regioes", description: "Ativar ou desativar regiões" },
  { command: "buscar", description: "Executar busca manual agora" },
  { command: "status", description: "Ver status do monitor" },
];

export interface TelegramBotDeps {
  token: string;
  chatId: string;
  repo: HomeFinderRepository;
  regions: RegionConfig[];
  monitor: MonitorService;
  config: AppConfig;
  botInfo?: BotConfig<Context>["botInfo"];
}

export interface TelegramBotController {
  bot: Bot;
  sendListingAlert: (alert: AlertDispatchPayload) => Promise<void>;
  sendSystemAlert: (message: string) => Promise<void>;
}

function isMessageNotModifiedError(err: unknown): boolean {
  if (err instanceof GrammyError) {
    return err.description.toLowerCase().includes("message is not modified");
  }
  if (err instanceof Error) {
    return err.message.toLowerCase().includes("message is not modified");
  }
  return false;
}

async function safeEditMessage(
  ctx: Context,
  text: string,
  replyMarkup: ReturnType<typeof buildFiltersKeyboard>
): Promise<void> {
  try {
    await ctx.editMessageText(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  } catch (err) {
    if (!isMessageNotModifiedError(err)) {
      throw err;
    }
  }
}

function formatSearchSummary(result: PollCycleResult): string {
  const lines = [
    `🔍 <b>Busca concluída:</b> ${result.listingsFetched} imóveis analisados, ${result.matchesCount} dentro dos filtros, ${result.alertsSent} novos alertas enviados.`,
  ];

  if (result.blocked) {
    lines.push("⚠️ O Redfin bloqueou a requisição durante esta busca.");
  } else if (result.errors.length > 0) {
    lines.push(
      `⚠️ Ocorreram erros em ${result.errors.length} região(ões): ${escapeHtml(result.errors[0].error)}`
    );
  }

  if (result.alertsSent === 0 && result.matches.length > 0) {
    const topMatches = result.matches.slice(0, 5);
    lines.push(
      "",
      `<b>Imóveis compatíveis já rastreados (${topMatches.length} de ${result.matches.length}):</b>`
    );
    for (const item of topMatches) {
      const { listing, estimateCurrent } = item.evaluation;
      lines.push(
        `• <a href="${escapeHtml(listing.redfinUrl)}">${escapeHtml(listing.address)}</a> (${escapeHtml(listing.city)}) — ${formatUsd(listing.price)} | ${formatUsd(estimateCurrent.totalMonthlyPayment)}/mês`
      );
    }
  }

  return lines.join("\n");
}

export function createTelegramBot(
  deps: TelegramBotDeps
): TelegramBotController {
  const { token, chatId, repo, regions, monitor, config, botInfo } = deps;

  const bot = botInfo ? new Bot(token, { botInfo }) : new Bot(token);

  bot.catch((err) => {
    console.error("Telegram bot error:", err.error);
  });

  const renderFiltersView = () => {
    const filters = repo.getFilters();
    const enabledMap = repo.getRegionEnabledMap();
    return {
      text: formatFiltersText(filters, regions, enabledMap),
      replyMarkup: buildFiltersKeyboard(filters),
    };
  };

  const renderRegionsView = () => {
    const enabledMap = repo.getRegionEnabledMap();
    return {
      text: formatRegionsText(regions, enabledMap),
      replyMarkup: buildRegionsKeyboard(regions, enabledMap),
    };
  };

  const renderStartView = () => ({
    text: [
      "🏡 <b>Home Finder Bot</b>",
      "",
      "Monitoramento automático de imóveis no Redfin com cálculo completo de PITI + HOA.",
      "",
      "<b>Comandos disponíveis:</b>",
      "• /filtros — Ajustar teto mensal, taxa, empréstimo, HOA, ano e pausa",
      "• /regioes — Ativar ou desativar regiões monitoradas",
      "• /buscar — Executar busca manual agora",
      "• /status — Ver status do monitor, janela e contadores",
    ].join("\n"),
    replyMarkup: buildMainMenuKeyboard(),
  });

  const renderStatusView = () => {
    const filters = repo.getFilters();
    const status = repo.getStatus();
    const enabledMap = repo.getRegionEnabledMap();
    const trackedListings = repo.countListings();

    return {
      text: formatStatusText({
        filters,
        status,
        regions,
        enabledMap,
        trackedListings,
        config,
      }),
      replyMarkup: buildMainMenuKeyboard(),
    };
  };

  bot.command(["start", "menu"], async (ctx) => {
    const { text, replyMarkup } = renderStartView();
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  });

  bot.command("filtros", async (ctx) => {
    const { text, replyMarkup } = renderFiltersView();
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  });

  bot.command("regioes", async (ctx) => {
    const { text, replyMarkup } = renderRegionsView();
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  });

  bot.command("status", async (ctx) => {
    const { text, replyMarkup } = renderStatusView();
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  });

  bot.callbackQuery("menu:start", async (ctx) => {
    const { text, replyMarkup } = renderStartView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("menu:filtros", async (ctx) => {
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("menu:regioes", async (ctx) => {
    const { text, replyMarkup } = renderRegionsView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("menu:status", async (ctx) => {
    const { text, replyMarkup } = renderStatusView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery();
  });

  bot.command("buscar", async (ctx) => {
    const result = await monitor.runOnce({ manual: true });
    await ctx.reply(formatSearchSummary(result), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  bot.callbackQuery(/^filter:max_monthly:(\d+)$/, async (ctx) => {
    const amount = Number(ctx.match[1]);
    repo.updateFilters({ maxMonthlyPayment: amount });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text: `Teto mensal atualizado para $${amount}`,
    });
  });

  bot.callbackQuery(/^filter:rate:(\d+(?:\.\d+)?|null)$/, async (ctx) => {
    const raw = ctx.match[1];
    const rate = raw === "null" ? null : Number(raw);
    repo.updateFilters({ interestRate: rate });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text:
        rate === null
          ? "Taxa: Qualquer (base 5.25%)"
          : `Taxa atualizada para ${rate.toFixed(2)}%`,
    });
  });

  bot.callbackQuery(/^filter:loan:(fha|conventional)$/, async (ctx) => {
    const loanType = ctx.match[1] as LoanType;
    repo.updateFilters({ loanType });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text: `Empréstimo atualizado para ${loanType === "fha" ? "FHA 3.5%" : "Conv 3%"}`,
    });
  });

  bot.callbackQuery(/^filter:max_hoa:(\d+|null)$/, async (ctx) => {
    const raw = ctx.match[1];
    const maxHoa = raw === "null" ? null : Number(raw);
    repo.updateFilters({ maxHoa });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text: maxHoa === null ? "HOA sem limite" : `HOA máximo: $${maxHoa}`,
    });
  });

  bot.callbackQuery(/^filter:min_year:(\d+|null)$/, async (ctx) => {
    const raw = ctx.match[1];
    const minYearBuilt = raw === "null" ? null : Number(raw);
    repo.updateFilters({ minYearBuilt });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text:
        minYearBuilt === null
          ? "Ano mínimo: qualquer"
          : `Ano mínimo: ${minYearBuilt}+`,
    });
  });

  bot.callbackQuery("bot:toggle_pause", async (ctx) => {
    const current = repo.getFilters();
    const updated = repo.updateFilters({ paused: !current.paused });
    const { text, replyMarkup } = renderFiltersView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text: updated.paused ? "Monitor pausado" : "Monitor retomado",
    });
  });

  bot.callbackQuery("bot:search_now", async (ctx) => {
    await ctx.answerCallbackQuery({ text: "Buscando imóveis..." });
    const result = await monitor.runOnce({ manual: true });
    await ctx.reply(formatSearchSummary(result), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  bot.callbackQuery(/^region:toggle:(.+)$/, async (ctx) => {
    const regionId = ctx.match[1];
    const targetRegion = regions.find((r) => r.id === regionId);
    if (!targetRegion) {
      await ctx.answerCallbackQuery({ text: "Região não encontrada." });
      return;
    }

    const enabled = repo.toggleRegion(regionId);
    const { text, replyMarkup } = renderRegionsView();
    await safeEditMessage(ctx, text, replyMarkup);
    await ctx.answerCallbackQuery({
      text: `${targetRegion.name}: ${enabled ? "ativada" : "desativada"}`,
    });
  });

  const sendListingAlert = async (alert: AlertDispatchPayload): Promise<void> => {
    if (!chatId.trim()) {
      return;
    }

    const text = formatListingAlertText({
      evaluation: alert.evaluation,
      alertKind: alert.alertKind,
      priceDropAmount: alert.priceDropAmount,
      previousPrice: alert.previousPrice,
    });
    const keyboard = buildListingAlertKeyboard(
      alert.evaluation,
      alert.alertKind
    );

    await bot.api.sendMessage(chatId, text, {
      parse_mode: "HTML",
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  };

  const sendSystemAlert = async (message: string): Promise<void> => {
    if (!chatId.trim()) {
      return;
    }
    await bot.api.sendMessage(chatId, message);
  };

  return {
    bot,
    sendListingAlert,
    sendSystemAlert,
  };
}
