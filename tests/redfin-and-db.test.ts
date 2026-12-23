import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadRegionsConfig } from "../src/config/regions.js";
import { HomeFinderRepository } from "../src/db/repository.js";
import { openDatabase } from "../src/db/schema.js";
import { RedfinBlockedError, RedfinClient } from "../src/redfin/client.js";
import { getMockGisJsonForRegion } from "../src/redfin/mocks.js";
import { parseRedfinCsv, parseRedfinGisJson } from "../src/redfin/parser.js";
import { buildZillowUrl } from "../src/redfin/zillow.js";
import type { PropertyListing, RegionConfig } from "../src/types.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "home-finder-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Regions Config", () => {
  it("loads the configured Orlando regions from /workspace/config/regions.json", () => {
    const loaded = loadRegionsConfig(path.resolve("/workspace/config/regions.json"));

    expect(loaded.regions).toHaveLength(9);
    expect(loaded.regions.map((r) => r.id)).toEqual([
      "clermont-minneola",
      "clermont-south",
      "cagan-crossings-192",
      "horizon-west",
      "oakland-wg-north",
      "lake-nona",
      "ocoee",
      "apopka-north",
      "casselberry-ws",
    ]);
    for (const region of loaded.regions) {
      expect(region.state).toBe("FL");
      expect(region.enabled).toBe(true);
      expect(region.estimatedTaxRate).toBeGreaterThan(0);
      expect(region.estimatedInsuranceAnnual).toBeGreaterThan(0);
    }
  });

  it("applies file defaults and built-in fallback defaults when tax/insurance are omitted", () => {
    const dir = createTempDir();

    const withFileDefaults = path.join(dir, "regions-defaults.json");
    fs.writeFileSync(
      withFileDefaults,
      JSON.stringify({
        defaults: {
          estimatedTaxRate: 0.0135,
          estimatedInsuranceAnnual: 2950,
        },
        regions: [
          {
            id: "test-region",
            name: "Test Region",
            poly: "28.5 -81.8,28.5 -81.7,28.6 -81.7,28.6 -81.8,28.5 -81.8",
            state: "FL",
            county: "Lake",
          },
        ],
      }),
    );

    const parsedWithFileDefaults = loadRegionsConfig(withFileDefaults);
    expect(parsedWithFileDefaults.regions[0]?.estimatedTaxRate).toBe(0.0135);
    expect(parsedWithFileDefaults.regions[0]?.estimatedInsuranceAnnual).toBe(2950);
    expect(parsedWithFileDefaults.regions[0]?.enabled).toBe(true);

    const withoutFileDefaults = path.join(dir, "regions-no-defaults.json");
    fs.writeFileSync(
      withoutFileDefaults,
      JSON.stringify({
        regions: [
          {
            id: "fallback-region",
            name: "Fallback Region",
            redfinRegionId: "12345",
            state: "FL",
            county: "Orange",
          },
        ],
      }),
    );

    const parsedFallback = loadRegionsConfig(withoutFileDefaults);
    expect(parsedFallback.defaults).toEqual({
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2600,
    });
    expect(parsedFallback.regions[0]?.estimatedTaxRate).toBe(0.012);
    expect(parsedFallback.regions[0]?.estimatedInsuranceAnnual).toBe(2600);
  });
});

describe("Zillow URL Builder", () => {
  it("handles full addresses with trailing city/state/zip without duplicating tokens", () => {
    expect(
      buildZillowUrl(
        "1245 Citrus Ridge Dr, Clermont, FL 34711",
        "Clermont",
        "FL",
        "34711",
      ),
    ).toBe("https://www.zillow.com/homes/1245-Citrus-Ridge-Dr-Clermont-FL-34711_rb/");
  });

  it("builds URL from separate address parts", () => {
    expect(
      buildZillowUrl("214 Meadowbrook Oaks Ct", "Ocoee", "FL", "34761"),
    ).toBe(
      "https://www.zillow.com/homes/214-Meadowbrook-Oaks-Ct-Ocoee-FL-34761_rb/",
    );
  });

  it("handles unit numbers, extra spaces/commas, and no-comma full addresses", () => {
    expect(
      buildZillowUrl("  905  Starke Lake Cir  #204 , ", "Ocoee", "FL", "34761"),
    ).toBe("https://www.zillow.com/homes/905-Starke-Lake-Cir-204-Ocoee-FL-34761_rb/");

    expect(
      buildZillowUrl("512 Tuskawilla Bend Rd Winter Springs FL 32708", "Winter Springs", "FL", "32708"),
    ).toBe(
      "https://www.zillow.com/homes/512-Tuskawilla-Bend-Rd-Winter-Springs-FL-32708_rb/",
    );

    expect(buildZillowUrl("   ")).toBe("https://www.zillow.com/homes/");
  });
});

describe("Redfin Parsers", () => {
  it("parses realistic CSV with quoted commas, excludes Condo/Townhouse, normalizes URLs, and generates Zillow URLs", () => {
    const csv = [
      'SALE TYPE,PROPERTY TYPE,ADDRESS,CITY,STATE OR PROVINCE,ZIP OR POSTAL CODE,PRICE,BEDS,BATHS,LOCATION,SQUARE FEET,YEAR BUILT,DAYS ON MARKET,HOA/MONTH,STATUS,URL (SEE HTTPS://WWW.REDFIN.COM),MLS#,LATITUDE,LONGITUDE',
      'MLS Listing,Single Family Residential,"1234 Oak Hollow Dr, Phase 2",Clermont,FL,34711,"$385,000",4,2.5,"Citrus Hills, North",2150,2019,5,$95,Active,/FL/Clermont/1234-Oak-Hollow-Dr-34711/home/555001,O6299001,28.56,-81.76',
      'MLS Listing,Townhouse,310 Cypress Cove Ter,Clermont,FL,34711,329000,3,2.5,Cypress Cove,1610,2020,7,215,Active,/FL/Clermont/310-Cypress-Cove-Ter-34711/home/555002,O6299002,28.55,-81.75',
      'MLS Listing,Condo/Co-op,905 Starke Lake Cir #204,Ocoee,FL,34761,275000,2,2,Starke Lake,1240,2012,18,380,Active,/FL/Ocoee/905-Starke-Lake-Cir-34761/home/555003,O6299003,28.57,-81.53',
      'MLS Listing,Single Family Residential,700 Pine St,Minneola,FL,34715,410000,3,2,Hills,1900,2021,2,,Active,https://www.redfin.com/FL/Minneola/700-Pine-St-34715/home/555004,O6299004,28.58,-81.74',
    ].join("\n");

    const listings = parseRedfinCsv(csv, "clermont-minneola");

    expect(listings).toHaveLength(2);

    expect(listings[0]).toMatchObject({
      id: "redfin-555001",
      redfinId: "555001",
      mlsId: "O6299001",
      regionId: "clermont-minneola",
      address: "1234 Oak Hollow Dr, Phase 2",
      city: "Clermont",
      state: "FL",
      zip: "34711",
      price: 385000,
      beds: 4,
      baths: 2.5,
      sqft: 2150,
      yearBuilt: 2019,
      hoaMonthly: 95,
      redfinUrl: "https://www.redfin.com/FL/Clermont/1234-Oak-Hollow-Dr-34711/home/555001",
      zillowUrl:
        "https://www.zillow.com/homes/1234-Oak-Hollow-Dr-Phase-2-Clermont-FL-34711_rb/",
      propertyType: "Single Family Residential",
      status: "Active",
    });

    expect(listings[1]).toMatchObject({
      id: "redfin-555004",
      hoaMonthly: 0,
      redfinUrl: "https://www.redfin.com/FL/Minneola/700-Pine-St-34715/home/555004",
      zillowUrl: "https://www.zillow.com/homes/700-Pine-St-Minneola-FL-34715_rb/",
    });
  });

  it("parses GIS JSON with {}&& prefix and filters out non-single-family homes", () => {
    const mockJson = getMockGisJsonForRegion("ocoee");
    expect(mockJson.startsWith("{}&&")).toBe(true);

    const parsed = parseRedfinGisJson(mockJson, "ocoee");
    expect(parsed).toHaveLength(3);
    expect(parsed[0]?.redfinUrl).toMatch(/^https:\/\/www\.redfin\.com\//);
    expect(parsed[0]?.zillowUrl).toMatch(/^https:\/\/www\.zillow\.com\/homes\//);

    const mixedJson =
      "{}&&" +
      JSON.stringify({
        payload: {
          homes: [
            {
              propertyId: 888001,
              streetLine: { value: "100 Main St" },
              city: "Ocoee",
              state: "FL",
              zip: "34761",
              price: { value: 360000 },
              beds: 3,
              baths: 2,
              sqFt: { value: 1800 },
              yearBuilt: { value: 2016 },
              hoa: { value: 50 },
              url: "/FL/Ocoee/100-Main-St-34761/home/888001",
              propertyType: 6,
            },
            {
              propertyId: 888002,
              streetLine: { value: "200 Condo Way" },
              city: "Ocoee",
              state: "FL",
              zip: "34761",
              price: { value: 250000 },
              url: "/FL/Ocoee/200-Condo-Way-34761/home/888002",
              propertyType: 3,
            },
            {
              propertyId: 888003,
              streetLine: { value: "300 Townhome Ln" },
              city: "Ocoee",
              state: "FL",
              zip: "34761",
              price: { value: 310000 },
              url: "/FL/Ocoee/300-Townhome-Ln-34761/home/888003",
              propertyType: 13,
            },
          ],
        },
      });

    const filtered = parseRedfinGisJson(mixedJson, "ocoee");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.id).toBe("redfin-888001");
  });
});

describe("RedfinClient Retries & Backoff", () => {
  const sampleRegion: RegionConfig = {
    id: "ocoee",
    name: "Ocoee (34761)",
    poly: "28.545 -81.595,28.545 -81.495,28.615 -81.495,28.615 -81.595,28.545 -81.595",
    state: "FL",
    county: "Orange",
    estimatedTaxRate: 0.0124,
    estimatedInsuranceAnnual: 2700,
    enabled: true,
  };

  it("retries with exponential backoff on HTTP 429 and succeeds when a later attempt returns 200 CSV", async () => {
    const csvPayload = [
      "PROPERTY TYPE,ADDRESS,CITY,STATE OR PROVINCE,ZIP OR POSTAL CODE,PRICE,BEDS,BATHS,SQUARE FEET,YEAR BUILT,HOA/MONTH,STATUS,URL,MLS#",
      "Single Family Residential,214 Meadowbrook Oaks Ct,Ocoee,FL,34761,365000,3,2,1790,2008,0,Active,/FL/Ocoee/214-Meadowbrook-Oaks-Ct-34761/home/10200201,O6242201",
    ].join("\n");

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      .mockResolvedValueOnce(new Response(csvPayload, { status: 200 }));

    const sleepDelays: number[] = [];
    const sleepFn = vi.fn(async (ms: number) => {
      sleepDelays.push(ms);
    });

    const client = new RedfinClient({
      useMocks: false,
      fetchFn,
      sleepFn,
      maxRetries: 3,
      baseDelayMs: 100,
    });

    const listings = await client.fetchRegionListings(sampleRegion);

    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleepFn).toHaveBeenCalledTimes(2);
    expect(sleepDelays[0]).toBeGreaterThanOrEqual(100);
    expect(sleepDelays[0]).toBeLessThan(125);
    expect(sleepDelays[1]).toBeGreaterThanOrEqual(200);
    expect(sleepDelays[1]).toBeLessThan(225);
    expect(listings).toHaveLength(1);
    expect(listings[0]?.id).toBe("redfin-10200201");
  });

  it("throws RedfinBlockedError when HTTP 403/429 retries are exhausted", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response("Forbidden", { status: 403 }));
    const sleepDelays: number[] = [];
    const sleepFn = vi.fn(async (ms: number) => {
      sleepDelays.push(ms);
    });

    const client = new RedfinClient({
      useMocks: false,
      fetchFn,
      sleepFn,
      maxRetries: 2,
      baseDelayMs: 50,
    });

    const error = await client
      .fetchRegionListings(sampleRegion)
      .catch((err: unknown) => err);

    expect(error).toBeInstanceOf(RedfinBlockedError);
    expect((error as RedfinBlockedError).status).toBe(403);
    expect((error as RedfinBlockedError).regionId).toBe("ocoee");
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleepFn).toHaveBeenCalledTimes(2);
    expect(sleepDelays[1]).toBeGreaterThan(sleepDelays[0]!);
  });
});

describe("SQLite Schema & Repository", () => {
  it("automatically creates nested parent directory when opening database", () => {
    const dir = createTempDir();
    const nestedDbPath = path.join(dir, "nested", "deep", "bot.sqlite");

    expect(fs.existsSync(path.dirname(nestedDbPath))).toBe(false);

    const db = openDatabase(nestedDbPath);
    try {
      expect(fs.existsSync(nestedDbPath)).toBe(true);
      const repo = new HomeFinderRepository(db);
      expect(repo.getFilters().maxMonthlyPayment).toBe(3200);
    } finally {
      db.close();
    }
  });

  it("suppresses duplicate alerts at same price and detects price drops", () => {
    const db = openDatabase(":memory:");
    try {
      const repo = new HomeFinderRepository(db);
      const baseListing: PropertyListing = {
        id: "redfin-999001",
        redfinId: "999001",
        mlsId: "O6999001",
        regionId: "ocoee",
        address: "214 Meadowbrook Oaks Ct",
        city: "Ocoee",
        state: "FL",
        zip: "34761",
        price: 365000,
        beds: 3,
        baths: 2,
        sqft: 1790,
        yearBuilt: 2008,
        hoaMonthly: 0,
        redfinUrl:
          "https://www.redfin.com/FL/Ocoee/214-Meadowbrook-Oaks-Ct-34761/home/999001",
        zillowUrl:
          "https://www.zillow.com/homes/214-Meadowbrook-Oaks-Ct-Ocoee-FL-34761_rb/",
        propertyType: "Single Family Residential",
        status: "Active",
        latitude: 28.57,
        longitude: -81.54,
        daysOnMarket: 6,
      };

      const first = repo.upsertListing(baseListing, "2026-01-15T14:00:00.000Z");
      expect(first.alertKind).toBe("new");
      expect(first.priceDropAmount).toBeNull();
      expect(first.previousNotifiedPrice).toBeNull();

      repo.markNotified(baseListing.id, baseListing.price, "2026-01-15T14:00:01.000Z");

      const duplicate = repo.upsertListing(baseListing, "2026-01-15T15:00:00.000Z");
      expect(duplicate.alertKind).toBeNull();
      expect(duplicate.priceDropAmount).toBeNull();
      expect(duplicate.previousNotifiedPrice).toBeNull();

      const dropped = repo.upsertListing(
        { ...baseListing, price: 350000 },
        "2026-01-15T16:00:00.000Z",
      );
      expect(dropped.alertKind).toBe("price_drop");
      expect(dropped.priceDropAmount).toBe(15000);
      expect(dropped.previousNotifiedPrice).toBe(365000);
      expect(dropped.record.initialPrice).toBe(365000);
      expect(dropped.record.previousPrice).toBe(365000);
      expect(dropped.record.price).toBe(350000);

      repo.markNotified(baseListing.id, 350000, "2026-01-15T16:00:01.000Z");

      const duplicateAfterDrop = repo.upsertListing(
        { ...baseListing, price: 350000 },
        "2026-01-15T17:00:00.000Z",
      );
      expect(duplicateAfterDrop.alertKind).toBeNull();
    } finally {
      db.close();
    }
  });
});
