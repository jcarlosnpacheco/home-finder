import { evaluateListing } from "../calculator/mortgage.js";
import type { HomeFinderRepository } from "../db/repository.js";
import { RedfinBlockedError, type RedfinClient } from "../redfin/client.js";
import type {
  BotStatusState,
  ListingAlertKind,
  ListingEvaluation,
  RegionConfig,
} from "../types.js";

export interface AlertDispatchPayload {
  evaluation: ListingEvaluation;
  alertKind: ListingAlertKind;
  priceDropAmount: number | null;
  previousPrice: number | null;
}

export interface MatchedListingResult {
  evaluation: ListingEvaluation;
  alertKind: ListingAlertKind | null;
  priceDropAmount: number | null;
  previousPrice: number | null;
  notified: boolean;
}

export interface PollCycleError {
  regionId: string;
  error: string;
}

export interface PollCycleResult {
  skipped: boolean;
  reason?: "paused" | "outside_window";
  regionsPolled: number;
  listingsFetched: number;
  matchesCount: number;
  alertsSent: number;
  matches: MatchedListingResult[];
  blocked: boolean;
  errors: PollCycleError[];
  status: BotStatusState;
}

export interface RunOnceOptions {
  manual?: boolean;
  now?: Date;
  regionIds?: string[];
}

export interface MonitorServiceOptions {
  repo: HomeFinderRepository;
  regions: RegionConfig[];
  redfinClient: RedfinClient;
  timezone: string;
  pollStartHour: number;
  pollEndHour: number;
  pollIntervalMinutes: number;
  regionDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  onAlert?: (alert: AlertDispatchPayload) => Promise<void> | void;
  onPersistentBlock?: (
    error: RedfinBlockedError,
    consecutiveBlocks: number
  ) => Promise<void> | void;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isWithinPollWindow(
  date: Date,
  timezone: string,
  startHour: number,
  endHour: number
): boolean {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const hourPart = parts.find((part) => part.type === "hour")?.value;
  const rawHour = Number(hourPart ?? formatter.format(date));
  const hour = rawHour === 24 ? 0 : rawHour;

  if (startHour === endHour) {
    return false;
  }
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  return hour >= startHour || hour < endHour;
}

export class MonitorService {
  private readonly repo: HomeFinderRepository;
  private readonly regions: RegionConfig[];
  private readonly redfinClient: RedfinClient;
  private readonly timezone: string;
  private readonly pollStartHour: number;
  private readonly pollEndHour: number;
  private readonly pollIntervalMinutes: number;
  private readonly regionDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly onAlert?: (alert: AlertDispatchPayload) => Promise<void> | void;
  private readonly onPersistentBlock?: (
    error: RedfinBlockedError,
    consecutiveBlocks: number
  ) => Promise<void> | void;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: MonitorServiceOptions) {
    this.repo = options.repo;
    this.regions = options.regions;
    this.redfinClient = options.redfinClient;
    this.timezone = options.timezone;
    this.pollStartHour = options.pollStartHour;
    this.pollEndHour = options.pollEndHour;
    this.pollIntervalMinutes = options.pollIntervalMinutes;
    this.regionDelayMs = options.regionDelayMs ?? 500;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.onAlert = options.onAlert;
    this.onPersistentBlock = options.onPersistentBlock;
  }

  async runOnce(options?: RunOnceOptions): Promise<PollCycleResult> {
    const now = options?.now ?? new Date();
    const nowIso = now.toISOString();
    const filters = this.repo.getFilters();

    if (!options?.manual) {
      if (filters.paused) {
        return {
          skipped: true,
          reason: "paused",
          regionsPolled: 0,
          listingsFetched: 0,
          matchesCount: 0,
          alertsSent: 0,
          matches: [],
          blocked: false,
          errors: [],
          status: this.repo.getStatus(),
        };
      }

      if (
        !isWithinPollWindow(
          now,
          this.timezone,
          this.pollStartHour,
          this.pollEndHour
        )
      ) {
        return {
          skipped: true,
          reason: "outside_window",
          regionsPolled: 0,
          listingsFetched: 0,
          matchesCount: 0,
          alertsSent: 0,
          matches: [],
          blocked: false,
          errors: [],
          status: this.repo.getStatus(),
        };
      }
    }

    const enabledMap = this.repo.getRegionEnabledMap();
    const requestedRegionIds = options?.regionIds
      ? new Set(options.regionIds)
      : null;

    const targetRegions = this.regions.filter((region) => {
      const isEnabled = enabledMap[region.id] ?? region.enabled;
      if (!isEnabled) {
        return false;
      }
      if (requestedRegionIds && !requestedRegionIds.has(region.id)) {
        return false;
      }
      return true;
    });

    let regionsPolled = 0;
    let listingsFetched = 0;
    let alertsSent = 0;
    const matches: MatchedListingResult[] = [];
    const errors: PollCycleError[] = [];
    let blockError: RedfinBlockedError | null = null;

    for (let i = 0; i < targetRegions.length; i++) {
      const region = targetRegions[i];
      if (i > 0 && this.regionDelayMs > 0) {
        await this.sleepFn(this.regionDelayMs);
      }

      try {
        const listings = await this.redfinClient.fetchRegionListings(region);
        regionsPolled += 1;
        listingsFetched += listings.length;

        for (const listing of listings) {
          const evaluation = evaluateListing(listing, region, filters);
          const upsertResult = this.repo.upsertListing(listing, nowIso);

          if (evaluation.matches) {
            let notified = false;

            if (
              upsertResult.alertKind === "new" ||
              upsertResult.alertKind === "price_drop"
            ) {
              if (this.onAlert) {
                await this.onAlert({
                  evaluation,
                  alertKind: upsertResult.alertKind,
                  priceDropAmount: upsertResult.priceDropAmount,
                  previousPrice: upsertResult.previousNotifiedPrice,
                });
              }
              this.repo.markNotified(listing.id, listing.price, nowIso);
              alertsSent += 1;
              notified = true;
            }

            matches.push({
              evaluation,
              alertKind: upsertResult.alertKind,
              priceDropAmount: upsertResult.priceDropAmount,
              previousPrice: upsertResult.previousNotifiedPrice,
              notified,
            });
          }
        }
      } catch (err) {
        if (err instanceof RedfinBlockedError) {
          blockError = err;
          errors.push({ regionId: region.id, error: err.message });
          break;
        }
        const message = err instanceof Error ? err.message : String(err);
        errors.push({ regionId: region.id, error: message });
      }
    }

    let status: BotStatusState;
    if (blockError) {
      const currentStatus = this.repo.getStatus();
      const nextConsecutiveBlocks = currentStatus.consecutiveBlocks + 1;
      let blockAlertSent = currentStatus.blockAlertSent;

      if (nextConsecutiveBlocks >= 2 && !currentStatus.blockAlertSent) {
        if (this.onPersistentBlock) {
          await this.onPersistentBlock(blockError, nextConsecutiveBlocks);
        }
        blockAlertSent = true;
      }

      status = this.repo.updateStatus({
        lastPollAt: nowIso,
        lastError: blockError.message,
        consecutiveBlocks: nextConsecutiveBlocks,
        blockAlertSent,
        lastPollListingsCount: listingsFetched,
        lastPollAlertsCount: alertsSent,
      });
    } else if (regionsPolled > 0) {
      status = this.repo.updateStatus({
        lastPollAt: nowIso,
        lastSuccessAt: nowIso,
        lastError: null,
        consecutiveBlocks: 0,
        blockAlertSent: false,
        lastPollListingsCount: listingsFetched,
        lastPollAlertsCount: alertsSent,
      });
    } else {
      status = this.repo.updateStatus({
        lastPollAt: nowIso,
        ...(errors.length > 0 ? { lastError: errors[0].error } : {}),
        lastPollListingsCount: listingsFetched,
        lastPollAlertsCount: alertsSent,
      });
    }

    return {
      skipped: false,
      regionsPolled,
      listingsFetched,
      matchesCount: matches.length,
      alertsSent,
      matches,
      blocked: blockError !== null,
      errors,
      status,
    };
  }

  start(): void {
    if (this.timer !== null) {
      return;
    }
    const intervalMs = this.pollIntervalMinutes * 60 * 1000;
    this.timer = setInterval(() => {
      void this.runOnce().catch((err) => {
        console.error("Scheduled poll cycle failed:", err);
      });
    }, intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
