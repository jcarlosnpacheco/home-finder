import type { PropertyListing, RegionConfig } from "../types.js";
import { getMockListingsForRegion } from "./mocks.js";
import { parseRedfinCsv, parseRedfinGisJson } from "./parser.js";

const REDFIN_GIS_CSV_ENDPOINT = "https://www.redfin.com/stingray/api/gis-csv";
const REDFIN_GIS_JSON_ENDPOINT = "https://www.redfin.com/stingray/api/gis";

const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/csv,application/json,text/plain,*/*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.redfin.com/",
  "Cache-Control": "no-cache",
};

export class RedfinBlockedError extends Error {
  public readonly status: number;
  public readonly regionId: string;

  constructor(status: number, regionId: string, message?: string) {
    super(
      message ?? `Redfin request blocked with HTTP ${status} for region "${regionId}"`
    );
    this.name = "RedfinBlockedError";
    this.status = status;
    this.regionId = regionId;
  }
}

export interface RedfinClientOptions {
  useMocks?: boolean;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  maxRetries?: number;
  baseDelayMs?: number;
}

export function normalizePolyForRedfin(poly: string): string {
  return poly
    .split(",")
    .map((pair) => {
      const trimmed = pair.trim();
      const parts = trimmed.split(/\s+/);
      if (parts.length !== 2) {
        return trimmed;
      }
      const first = Number(parts[0]);
      const second = Number(parts[1]);
      if (Number.isFinite(first) && Number.isFinite(second) && first > 0 && second < 0) {
        return `${parts[1]} ${parts[0]}`;
      }
      return `${parts[0]} ${parts[1]}`;
    })
    .filter(Boolean)
    .join(",");
}

function buildQueryParams(region: RegionConfig): URLSearchParams {
  const params = new URLSearchParams({
    al: "1",
    num_homes: "350",
    ord: "redfin-recommended-asc",
    page_number: "1",
    sf: "1,2,3,5,6,7",
    status: "9",
    uipt: "1",
    v: "8",
  });

  if (region.poly) {
    params.set("poly", normalizePolyForRedfin(region.poly));
  } else if (region.redfinRegionId) {
    params.set("region_id", region.redfinRegionId);
    params.set("region_type", String(region.redfinRegionType ?? 6));
  }

  return params;
}

export function buildRedfinGisCsvUrl(region: RegionConfig): string {
  return `${REDFIN_GIS_CSV_ENDPOINT}?${buildQueryParams(region).toString()}`;
}

export function buildRedfinGisJsonUrl(region: RegionConfig): string {
  return `${REDFIN_GIS_JSON_ENDPOINT}?${buildQueryParams(region).toString()}`;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isBlockedStatus(status: number): boolean {
  return status === 403 || status === 429;
}

function isRetryableStatus(status: number): boolean {
  return isBlockedStatus(status) || (status >= 500 && status <= 599);
}

function looksLikeHtmlChallenge(body: string): boolean {
  const head = body.trimStart().slice(0, 200).toLowerCase();
  return head.startsWith("<!doctype") || head.startsWith("<html");
}

function looksLikeCsvPayload(body: string): boolean {
  const firstLine = body.trimStart().split(/\r?\n/, 1)[0]?.toUpperCase() ?? "";
  return firstLine.includes("ADDRESS") && firstLine.includes("PRICE");
}

export class RedfinClient {
  private readonly useMocks: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(options: RedfinClientOptions = {}) {
    this.useMocks = options.useMocks ?? false;
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 1500;
  }

  private computeDelayMs(attempt: number): number {
    const exponential = this.baseDelayMs * Math.pow(2, attempt);
    const jitter = Math.floor(Math.random() * Math.min(250, this.baseDelayMs * 0.1));
    return exponential + jitter;
  }

  private async fetchTextWithRetry(
    url: string,
    regionId: string,
    acceptHeader: string
  ): Promise<{ status: number; body: string }> {
    let lastStatus = 0;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.fetchFn(url, {
          method: "GET",
          headers: {
            ...BROWSER_HEADERS,
            Accept: acceptHeader,
          },
        });

        lastStatus = response.status;

        if (response.ok) {
          const body = await response.text();
          return { status: response.status, body };
        }

        if (isRetryableStatus(response.status) && attempt < this.maxRetries) {
          await this.sleepFn(this.computeDelayMs(attempt));
          continue;
        }

        if (isBlockedStatus(response.status)) {
          throw new RedfinBlockedError(response.status, regionId);
        }

        throw new Error(
          `Redfin HTTP ${response.status} (${response.statusText}) for region "${regionId}"`
        );
      } catch (error) {
        if (error instanceof RedfinBlockedError) {
          throw error;
        }
        lastError = error;
        if (attempt < this.maxRetries && lastStatus === 0) {
          await this.sleepFn(this.computeDelayMs(attempt));
          continue;
        }
        throw error;
      }
    }

    if (isBlockedStatus(lastStatus)) {
      throw new RedfinBlockedError(lastStatus, regionId);
    }
    throw lastError instanceof Error
      ? lastError
      : new Error(`Redfin request failed for region "${regionId}"`);
  }

  async fetchRegionListings(region: RegionConfig): Promise<PropertyListing[]> {
    if (this.useMocks) {
      return getMockListingsForRegion(region.id);
    }

    const csvUrl = buildRedfinGisCsvUrl(region);

    try {
      const { body } = await this.fetchTextWithRetry(
        csvUrl,
        region.id,
        "text/csv,text/plain,*/*"
      );

      if (!looksLikeHtmlChallenge(body) && looksLikeCsvPayload(body)) {
        return parseRedfinCsv(body, region.id);
      }
    } catch (error) {
      if (error instanceof RedfinBlockedError) {
        throw error;
      }
      // Fall through to GIS JSON fallback for non-blocked CSV failures.
    }

    const jsonUrl = buildRedfinGisJsonUrl(region);
    const { body: jsonBody } = await this.fetchTextWithRetry(
      jsonUrl,
      region.id,
      "application/json,text/plain,*/*"
    );

    if (looksLikeHtmlChallenge(jsonBody)) {
      throw new RedfinBlockedError(
        403,
        region.id,
        `Redfin returned HTML challenge page for region "${region.id}"`
      );
    }

    return parseRedfinGisJson(jsonBody, region.id);
  }
}
