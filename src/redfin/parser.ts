import type { PropertyListing } from "../types.js";
import { buildZillowUrl } from "./zillow.js";

const REDFIN_BASE_URL = "https://www.redfin.com";

const EXCLUDED_PROPERTY_TYPES = [
  "condo",
  "co-op",
  "coop",
  "townhouse",
  "townhome",
  "multi-family",
  "multifamily",
  "vacant land",
  "land",
  "mobile",
  "manufactured",
  "timeshare",
  "apartment",
  "other",
];

const INCLUDED_PROPERTY_TYPES = [
  "single family residential",
  "single-family",
  "single family",
  "house",
  "sfr",
];

function isSingleFamilyPropertyType(rawType: string): boolean {
  const normalized = rawType.trim().toLowerCase();
  if (!normalized) {
    return true;
  }

  for (const excluded of EXCLUDED_PROPERTY_TYPES) {
    if (normalized.includes(excluded)) {
      return false;
    }
  }

  for (const included of INCLUDED_PROPERTY_TYPES) {
    if (normalized.includes(included)) {
      return true;
    }
  }

  return false;
}

function normalizeRedfinUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith("/")) {
    return `${REDFIN_BASE_URL}${trimmed}`;
  }
  return `${REDFIN_BASE_URL}/${trimmed}`;
}

function extractRedfinId(redfinUrl: string, fallbackPropertyId?: string | null): string | null {
  if (fallbackPropertyId && fallbackPropertyId.trim() !== "") {
    return fallbackPropertyId.trim();
  }
  const match = redfinUrl.match(/\/home\/(\d+)/i);
  if (match?.[1]) {
    return match[1];
  }
  return null;
}

function buildStableListingId(
  redfinId: string | null,
  mlsId: string | null,
  address: string,
  city: string,
  state: string,
  zip: string
): string {
  if (redfinId) {
    return `redfin-${redfinId}`;
  }
  if (mlsId) {
    return `mls-${mlsId}`;
  }
  const slug = [address, city, state, zip]
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .join("-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `addr-${slug}`;
}

function parseNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  const str = String(raw).trim();
  if (!str || str === "-" || str.toLowerCase() === "null" || str.toLowerCase() === "n/a") {
    return null;
  }
  const cleaned = str.replace(/[$,\s]/g, "");
  if (!cleaned) {
    return null;
  }
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseInteger(raw: unknown): number | null {
  const num = parseNumber(raw);
  return num === null ? null : Math.round(num);
}

function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim() !== ""));
}

function buildHeaderIndex(headers: string[]): Map<string, number> {
  const index = new Map<string, number>();
  headers.forEach((rawHeader, i) => {
    const normalized = rawHeader.trim().toUpperCase();
    if (!index.has(normalized)) {
      index.set(normalized, i);
    }
  });
  return index;
}

function getColumn(
  row: string[],
  headerIndex: Map<string, number>,
  candidates: string[]
): string {
  for (const candidate of candidates) {
    const idx = headerIndex.get(candidate.toUpperCase());
    if (idx !== undefined && idx < row.length) {
      return row[idx]?.trim() ?? "";
    }
  }

  for (const [header, idx] of headerIndex.entries()) {
    for (const candidate of candidates) {
      if (header.startsWith(candidate.toUpperCase()) && idx < row.length) {
        return row[idx]?.trim() ?? "";
      }
    }
  }

  return "";
}

export function parseRedfinCsv(csvText: string, regionId: string): PropertyListing[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return [];
  }

  const headers = rows[0] ?? [];
  const headerIndex = buildHeaderIndex(headers);
  const listings: PropertyListing[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i] ?? [];
    const address = getColumn(row, headerIndex, ["ADDRESS"]);
    const price = parseInteger(getColumn(row, headerIndex, ["PRICE"]));
    if (!address || price === null || price <= 0) {
      continue;
    }

    const rawPropertyType = getColumn(row, headerIndex, ["PROPERTY TYPE"]);
    if (!isSingleFamilyPropertyType(rawPropertyType)) {
      continue;
    }

    const propertyType = rawPropertyType || "Single Family Residential";
    const saleType = getColumn(row, headerIndex, ["SALE TYPE"]);
    const isNewConstruction =
      /new construction/i.test(saleType) || /\bplan$/i.test(address);
    const city = getColumn(row, headerIndex, ["CITY"]);
    const state = getColumn(row, headerIndex, ["STATE OR PROVINCE", "STATE"]);
    const zip = getColumn(row, headerIndex, ["ZIP OR POSTAL CODE", "ZIP"]);
    const rawUrl = getColumn(row, headerIndex, ["URL (SEE HTTP", "URL"]);
    const redfinUrl = normalizeRedfinUrl(rawUrl);
    const mlsRaw = getColumn(row, headerIndex, ["MLS#", "MLS"]);
    const mlsId = mlsRaw ? mlsRaw : null;
    const redfinId = extractRedfinId(redfinUrl);
    const hoaParsed = parseNumber(getColumn(row, headerIndex, ["HOA/MONTH", "HOA"]));
    const hoaMonthly = hoaParsed !== null && hoaParsed >= 0 ? hoaParsed : 0;

    listings.push({
      id: buildStableListingId(redfinId, mlsId, address, city, state, zip),
      redfinId,
      mlsId,
      regionId,
      address,
      city,
      state,
      zip,
      price,
      beds: parseNumber(getColumn(row, headerIndex, ["BEDS"])),
      baths: parseNumber(getColumn(row, headerIndex, ["BATHS"])),
      sqft: parseInteger(getColumn(row, headerIndex, ["SQUARE FEET", "SQFT"])),
      yearBuilt: parseInteger(getColumn(row, headerIndex, ["YEAR BUILT"])),
      hoaMonthly,
      redfinUrl,
      zillowUrl: buildZillowUrl(address, city, state, zip),
      propertyType,
      status: getColumn(row, headerIndex, ["STATUS"]) || "Active",
      isNewConstruction,
      latitude: parseNumber(getColumn(row, headerIndex, ["LATITUDE"])),
      longitude: parseNumber(getColumn(row, headerIndex, ["LONGITUDE"])),
      daysOnMarket: parseInteger(getColumn(row, headerIndex, ["DAYS ON MARKET"])),
    });
  }

  return listings;
}

function unwrapValue<T>(field: unknown): T | null {
  if (field === null || field === undefined) {
    return null;
  }
  if (typeof field === "object" && field !== null && "value" in field) {
    return ((field as { value?: T }).value ?? null) as T | null;
  }
  return field as T;
}

function mapRedfinNumericPropertyType(code: number): string {
  switch (code) {
    case 1:
    case 6:
      return "Single Family Residential";
    case 3:
      return "Condo/Co-op";
    case 4:
      return "Multi-Family";
    case 5:
      return "Vacant Land";
    case 10:
      return "Mobile/Manufactured Home";
    case 13:
      return "Townhouse";
    default:
      return `PropertyType(${code})`;
  }
}

export function parseRedfinGisJson(rawBody: string, regionId: string): PropertyListing[] {
  const trimmed = rawBody.trim().replace(/^\{\}&&/, "");
  if (!trimmed) {
    return [];
  }

  const parsed = JSON.parse(trimmed) as {
    payload?: {
      homes?: Array<Record<string, unknown>>;
    };
  };

  const homes = parsed?.payload?.homes;
  if (!Array.isArray(homes)) {
    return [];
  }

  const listings: PropertyListing[] = [];

  for (const home of homes) {
    const rawAddress =
      unwrapValue<string>(home.streetLine) ?? unwrapValue<string>(home.address) ?? "";
    const address = String(rawAddress ?? "").trim();
    const price = parseInteger(unwrapValue(home.price));
    if (!address || price === null || price <= 0) {
      continue;
    }

    const rawPropType = unwrapValue<string | number>(home.propertyType);
    const propertyType =
      typeof rawPropType === "number"
        ? mapRedfinNumericPropertyType(rawPropType)
        : String(rawPropType ?? "").trim() || "Single Family Residential";

    if (!isSingleFamilyPropertyType(propertyType)) {
      continue;
    }

    const city = String(unwrapValue<string>(home.city) ?? "").trim();
    const state = String(unwrapValue<string>(home.state) ?? "").trim();
    const zip = String(
      unwrapValue<string>(home.zip) ?? unwrapValue<string>(home.postalCode) ?? ""
    ).trim();

    const rawUrl = String(unwrapValue<string>(home.url) ?? "").trim();
    const redfinUrl = normalizeRedfinUrl(rawUrl);

    const rawPropertyId =
      unwrapValue<string | number>(home.propertyId) ??
      unwrapValue<string | number>(home.listingId);
    const redfinId = extractRedfinId(
      redfinUrl,
      rawPropertyId !== null && rawPropertyId !== undefined ? String(rawPropertyId) : null
    );

    const rawMlsId = unwrapValue<string | number>(home.mlsId);
    const mlsId =
      rawMlsId !== null && rawMlsId !== undefined && String(rawMlsId).trim() !== ""
        ? String(rawMlsId).trim()
        : null;

    const hoaParsed = parseNumber(
      unwrapValue(home.hoa) ?? unwrapValue(home.hoaMonthly)
    );
    const hoaMonthly = hoaParsed !== null && hoaParsed >= 0 ? hoaParsed : 0;

    const latLong = unwrapValue<{ latitude?: number; longitude?: number }>(home.latLong);
    const latitude = parseNumber(latLong?.latitude ?? unwrapValue(home.latitude));
    const longitude = parseNumber(latLong?.longitude ?? unwrapValue(home.longitude));

    listings.push({
      id: buildStableListingId(redfinId, mlsId, address, city, state, zip),
      redfinId,
      mlsId,
      regionId,
      address,
      city,
      state,
      zip,
      price,
      beds: parseNumber(unwrapValue(home.beds)),
      baths: parseNumber(unwrapValue(home.baths)),
      sqft: parseInteger(unwrapValue(home.sqFt) ?? unwrapValue(home.sqft)),
      yearBuilt: parseInteger(unwrapValue(home.yearBuilt)),
      hoaMonthly,
      redfinUrl,
      zillowUrl: buildZillowUrl(address, city, state, zip),
      propertyType,
      status: String(
        unwrapValue<string>(home.mlsStatus) ?? unwrapValue<string>(home.status) ?? "Active"
      ).trim(),
      latitude,
      longitude,
      daysOnMarket: parseInteger(
        unwrapValue(home.dom) ?? unwrapValue(home.daysOnMarket)
      ),
    });
  }

  return listings;
}
