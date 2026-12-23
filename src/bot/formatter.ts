import { InlineKeyboard } from "grammy";
import { formatUsd } from "../calculator/mortgage.js";
import type { AppConfig } from "../config/env.js";
import type {
  BotStatusState,
  ListingAlertKind,
  ListingEvaluation,
  MortgageBreakdown,
  RegionConfig,
  UserFilters,
} from "../types.js";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatSpecsLine(evaluation: ListingEvaluation): string {
  const { listing } = evaluation;
  const beds = listing.beds !== null ? `${listing.beds} qts` : "N/D qts";
  const baths = listing.baths !== null ? `${listing.baths} banh` : "N/D banh";
  const sqft =
    listing.sqft !== null
      ? `${listing.sqft.toLocaleString("en-US")} sqft`
      : "N/D sqft";
  const year =
    listing.yearBuilt !== null ? `Ano ${listing.yearBuilt}` : "Ano N/D";
  return `${beds} | ${baths} | ${sqft} | ${year}`;
}

function formatRateBreakdownHtml(
  label: string,
  breakdown: MortgageBreakdown
): string {
  const insuranceLabel = breakdown.loanType === "fha" ? "MIP" : "PMI";
  return [
    `• <b>${escapeHtml(label)} (${breakdown.interestRate.toFixed(2)}%): ${formatUsd(breakdown.totalMonthlyPayment)}/mês</b>`,
    `  P&amp;I: ${formatUsd(breakdown.principalAndInterest)} | ${insuranceLabel}: ${formatUsd(breakdown.monthlyMortgageInsurance)} | Taxa Prop.: ${formatUsd(breakdown.monthlyPropertyTax)} | Seguro: ${formatUsd(breakdown.monthlyInsurance)} | HOA: ${formatUsd(breakdown.hoaMonthly)}`,
  ].join("\n");
}

export function buildWhatsAppShareUrl(
  evaluation: ListingEvaluation,
  alertKind: ListingAlertKind
): string {
  const { listing, region, estimate525, estimate675 } = evaluation;
  const fullAddress = `${listing.address}, ${listing.city}, ${listing.state} ${listing.zip}`;
  const header =
    alertKind === "price_drop" ? "Baixa de Preço" : "Nova Casa Encontrada";

  const lines = [
    `${header} - ${region.name}`,
    `Endereço: ${fullAddress}`,
    `Preço: ${formatUsd(listing.price)}`,
    `Specs: ${formatSpecsLine(evaluation)}`,
    `HOA: ${formatUsd(listing.hoaMonthly)}/mês`,
    `Parcela est. (5.25%): ${formatUsd(estimate525.totalMonthlyPayment)}/mês`,
    `Parcela est. (6.75%): ${formatUsd(estimate675.totalMonthlyPayment)}/mês`,
    `Redfin: ${listing.redfinUrl}`,
    `Zillow: ${listing.zillowUrl}`,
  ];

  return `https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`;
}

export function buildListingAlertKeyboard(
  evaluation: ListingEvaluation,
  alertKind: ListingAlertKind
): InlineKeyboard {
  return new InlineKeyboard()
    .url("Ver no Redfin", evaluation.listing.redfinUrl)
    .url("Ver no Zillow", evaluation.listing.zillowUrl)
    .row()
    .url("Compartilhar WhatsApp", buildWhatsAppShareUrl(evaluation, alertKind));
}

export function formatListingAlertText(params: {
  evaluation: ListingEvaluation;
  alertKind: ListingAlertKind;
  priceDropAmount?: number | null;
  previousPrice?: number | null;
}): string {
  const { evaluation, alertKind, priceDropAmount, previousPrice } = params;
  const { listing, region, estimateCurrent, estimate525, estimate675 } =
    evaluation;

  const fullAddress = `${listing.address}, ${listing.city}, ${listing.state} ${listing.zip}`;

  let header = "🏡 <b>Nova Casa</b>";
  if (alertKind === "price_drop") {
    const dropParts: string[] = [];
    if (priceDropAmount !== null && priceDropAmount !== undefined) {
      dropParts.push(`-${formatUsd(priceDropAmount)}`);
    }
    if (previousPrice !== null && previousPrice !== undefined) {
      dropParts.push(`de ${formatUsd(previousPrice)}`);
    }
    const suffix = dropParts.length > 0 ? ` (${dropParts.join(" ")})` : "";
    header = `📉 <b>Baixa de Preço${escapeHtml(suffix)}</b>`;
  }

  const loanLabel =
    estimateCurrent.loanType === "fha" ? "FHA 3.5%" : "Convencional 3%";

  const lines: string[] = [
    header,
    `📍 <b>${escapeHtml(region.name)}</b> — ${escapeHtml(region.county)} County`,
    `🏠 ${escapeHtml(fullAddress)}`,
    "",
    `💵 <b>Preço:</b> ${formatUsd(listing.price)}`,
    `🛏️ <b>Detalhes:</b> ${escapeHtml(formatSpecsLine(evaluation))}`,
    `🏘️ <b>HOA/mês:</b> ${formatUsd(listing.hoaMonthly)}`,
    "",
    `📊 <b>Parcela estimada (PITI + HOA — ${escapeHtml(loanLabel)}):</b>`,
  ];

  const currentIsDifferent =
    Math.abs(estimateCurrent.interestRate - 5.25) >= 0.005 &&
    Math.abs(estimateCurrent.interestRate - 6.75) >= 0.005;

  if (currentIsDifferent) {
    lines.push(formatRateBreakdownHtml("Taxa Atual", estimateCurrent));
  }

  lines.push(formatRateBreakdownHtml("Taxa 5.25%", estimate525));
  lines.push(formatRateBreakdownHtml("Taxa 6.75%", estimate675));

  return lines.join("\n");
}

export function formatFiltersText(
  filters: UserFilters,
  regions: RegionConfig[],
  enabledMap: Record<string, boolean>
): string {
  const enabledRegions = regions.filter(
    (region) => enabledMap[region.id] ?? region.enabled
  );
  const loanLabel =
    filters.loanType === "fha" ? "FHA (3.5% entrada)" : "Convencional (3% entrada)";
  const hoaLabel =
    filters.maxHoa !== null ? `${formatUsd(filters.maxHoa)}/mês` : "Sem limite";
  const yearLabel =
    filters.minYearBuilt !== null ? `${filters.minYearBuilt}+` : "Qualquer";
  const bedsLabel =
    filters.minBeds !== null ? `${filters.minBeds}+` : "Qualquer";
  const rateLabel =
    filters.interestRate !== null
      ? `${filters.interestRate.toFixed(2)}%`
      : "Qualquer (base 5.25%)";
  const statusLabel = filters.paused ? "⏸️ Pausado" : "✅ Ativo";

  return [
    "⚙️ <b>Filtros Atuais</b>",
    "",
    `• <b>Status:</b> ${statusLabel}`,
    `• <b>Teto mensal (PITI + HOA):</b> ${formatUsd(filters.maxMonthlyPayment)}`,
    `• <b>Taxa simulada:</b> ${escapeHtml(rateLabel)}`,
    `• <b>Empréstimo:</b> ${escapeHtml(loanLabel)}`,
    `• <b>HOA máximo:</b> ${escapeHtml(hoaLabel)}`,
    `• <b>Ano mínimo:</b> ${escapeHtml(yearLabel)}`,
    `• <b>Quartos mínimos:</b> ${escapeHtml(bedsLabel)}`,
    `• <b>Regiões ativas:</b> ${enabledRegions.length}/${regions.length}`,
  ].join("\n");
}

function markOption(selected: boolean, label: string): string {
  return selected ? `✓ ${label}` : label;
}

export function buildMainMenuKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("⚙️ Filtros", "menu:filtros")
    .text("🗺️ Regiões", "menu:regioes")
    .row()
    .text("🔍 Buscar Agora", "bot:search_now")
    .text("📡 Status", "menu:status");
}

export function buildFiltersKeyboard(filters: UserFilters): InlineKeyboard {
  const maxMonthlyRow1 = [2800, 3000, 3200, 3400];
  const maxMonthlyRow2 = [3600, 3800, 4000];
  const rateOptions = [5.25, 6.0, 6.75];
  const hoaOptions: Array<number | null> = [150, 200, 250, null];
  const yearOptions: Array<number | null> = [2020, 2015, 2005, null];

  const kb = new InlineKeyboard();

  for (const amount of maxMonthlyRow1) {
    kb.text(
      markOption(filters.maxMonthlyPayment === amount, `$${amount}`),
      `filter:max_monthly:${amount}`
    );
  }
  kb.row();

  for (const amount of maxMonthlyRow2) {
    kb.text(
      markOption(filters.maxMonthlyPayment === amount, `$${amount}`),
      `filter:max_monthly:${amount}`
    );
  }
  kb.row();

  for (const rate of rateOptions) {
    kb.text(
      markOption(
        filters.interestRate !== null &&
          Math.abs(filters.interestRate - rate) < 0.005,
        `${rate.toFixed(2)}%`
      ),
      `filter:rate:${rate.toFixed(2)}`
    );
  }
  kb.text(
    markOption(filters.interestRate === null, "Qualquer"),
    "filter:rate:null"
  );
  kb.row();

  kb.text(
    markOption(filters.loanType === "fha", "FHA 3.5%"),
    "filter:loan:fha"
  );
  kb.text(
    markOption(filters.loanType === "conventional", "Conv 3%"),
    "filter:loan:conventional"
  );
  kb.row();

  for (const hoa of hoaOptions) {
    const label = hoa === null ? "Sem limite" : `$${hoa}`;
    const value = hoa === null ? "null" : String(hoa);
    kb.text(
      markOption(filters.maxHoa === hoa, label),
      `filter:max_hoa:${value}`
    );
  }
  kb.row();

  for (const year of yearOptions) {
    const label = year === null ? "Qualquer" : `${year}+`;
    const value = year === null ? "null" : String(year);
    kb.text(
      markOption(filters.minYearBuilt === year, label),
      `filter:min_year:${value}`
    );
  }
  kb.row();

  kb.text(
    filters.paused ? "▶️ Retomar" : "⏸️ Pausar",
    "bot:toggle_pause"
  );
  kb.text("🔍 Buscar Agora", "bot:search_now");
  kb.row();
  kb.text("🏠 Menu Principal", "menu:start");

  return kb;
}

export function formatRegionsText(
  regions: RegionConfig[],
  enabledMap: Record<string, boolean>
): string {
  const lines = ["🗺️ <b>Regiões Monitoradas</b>", ""];
  for (const region of regions) {
    const enabled = enabledMap[region.id] ?? region.enabled;
    const icon = enabled ? "✅" : "⬜";
    lines.push(
      `${icon} <b>${escapeHtml(region.name)}</b> (${escapeHtml(region.county)}, ${escapeHtml(region.state)}) — Taxa: ${(region.estimatedTaxRate * 100).toFixed(2)}% | Seguro: ${formatUsd(region.estimatedInsuranceAnnual)}/ano`
    );
  }
  lines.push("", "Toque em uma região abaixo para ativar ou desativar:");
  return lines.join("\n");
}

export function buildRegionsKeyboard(
  regions: RegionConfig[],
  enabledMap: Record<string, boolean>
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const region of regions) {
    const enabled = enabledMap[region.id] ?? region.enabled;
    const icon = enabled ? "✅" : "⬜";
    kb.text(`${icon} ${region.name}`, `region:toggle:${region.id}`).row();
  }
  kb.text("🏠 Menu Principal", "menu:start");
  return kb;
}

export function formatStatusText(params: {
  filters: UserFilters;
  status: BotStatusState;
  regions: RegionConfig[];
  enabledMap: Record<string, boolean>;
  trackedListings: number;
  config: AppConfig;
}): string {
  const { filters, status, regions, enabledMap, trackedListings, config } =
    params;

  const enabledCount = regions.filter(
    (region) => enabledMap[region.id] ?? region.enabled
  ).length;

  return [
    "📡 <b>Status do Monitor</b>",
    "",
    `• <b>Estado:</b> ${filters.paused ? "⏸️ Pausado" : "✅ Ativo"}`,
    `• <b>Modo Redfin:</b> ${config.redfinUseMocks ? "Mocks" : "Ao vivo"}`,
    `• <b>Janela de busca:</b> ${String(config.pollStartHour).padStart(2, "0")}:00–${String(config.pollEndHour).padStart(2, "0")}:00 (${escapeHtml(config.timezone)})`,
    `• <b>Intervalo:</b> ${config.pollIntervalMinutes} min`,
    `• <b>Regiões ativas:</b> ${enabledCount}/${regions.length}`,
    `• <b>Imóveis rastreados:</b> ${trackedListings}`,
    `• <b>Última verificação:</b> ${status.lastPollAt ? escapeHtml(status.lastPollAt) : "Nunca"}`,
    `• <b>Último sucesso:</b> ${status.lastSuccessAt ? escapeHtml(status.lastSuccessAt) : "Nunca"}`,
    `• <b>Imóveis no último ciclo:</b> ${status.lastPollListingsCount}`,
    `• <b>Alertas no último ciclo:</b> ${status.lastPollAlertsCount}`,
    `• <b>Bloqueios consecutivos:</b> ${status.consecutiveBlocks}`,
    `• <b>Último erro:</b> ${status.lastError ? escapeHtml(status.lastError) : "Nenhum"}`,
    "",
    `• <b>Teto mensal:</b> ${formatUsd(filters.maxMonthlyPayment)} (${filters.loanType.toUpperCase()} @ ${filters.interestRate !== null ? `${filters.interestRate.toFixed(2)}%` : "Qualquer/5.25%"})`,
  ].join("\n");
}
