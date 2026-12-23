import type Database from "better-sqlite3";
import type {
  BotStatusState,
  ListingAlertKind,
  LoanType,
  PropertyListing,
  RegionConfig,
  StoredListingRecord,
  UpdateFiltersInput,
  UserFilters,
} from "../types.js";

interface FiltersRow {
  id: number;
  max_monthly_payment: number;
  interest_rate: number;
  loan_type: string;
  max_hoa: number | null;
  min_year_built: number | null;
  min_beds: number | null;
  paused: number;
  updated_at: string;
}

interface RegionStateRow {
  region_id: string;
  enabled: number;
  updated_at: string;
}

interface ListingRow {
  id: string;
  redfin_id: string | null;
  region_id: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  initial_price: number;
  previous_price: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  year_built: number | null;
  hoa_monthly: number;
  redfin_url: string;
  zillow_url: string;
  property_type: string;
  status: string;
  first_seen_at: string;
  last_seen_at: string;
  last_notified_at: string | null;
  last_notified_price: number | null;
  raw_json: string | null;
}

interface BotStatusRow {
  id: number;
  last_poll_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  consecutive_blocks: number;
  block_alert_sent: number;
  last_poll_listings_count: number;
  last_poll_alerts_count: number;
}

export interface UpsertListingResult {
  record: StoredListingRecord;
  alertKind: ListingAlertKind | null;
  priceDropAmount: number | null;
  previousNotifiedPrice: number | null;
}

function mapFiltersRow(row: FiltersRow): UserFilters {
  return {
    maxMonthlyPayment: row.max_monthly_payment,
    interestRate: row.interest_rate,
    loanType: row.loan_type as LoanType,
    maxHoa: row.max_hoa,
    minYearBuilt: row.min_year_built,
    minBeds: row.min_beds,
    paused: Boolean(row.paused),
    updatedAt: row.updated_at,
  };
}

function mapListingRow(row: ListingRow): StoredListingRecord {
  return {
    id: row.id,
    redfinId: row.redfin_id,
    regionId: row.region_id,
    address: row.address,
    city: row.city,
    state: row.state,
    zip: row.zip,
    price: row.price,
    initialPrice: row.initial_price,
    previousPrice: row.previous_price,
    beds: row.beds,
    baths: row.baths,
    sqft: row.sqft,
    yearBuilt: row.year_built,
    hoaMonthly: row.hoa_monthly,
    redfinUrl: row.redfin_url,
    zillowUrl: row.zillow_url,
    propertyType: row.property_type,
    status: row.status,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    lastNotifiedAt: row.last_notified_at,
    lastNotifiedPrice: row.last_notified_price,
  };
}

function mapBotStatusRow(row: BotStatusRow): BotStatusState {
  return {
    lastPollAt: row.last_poll_at,
    lastSuccessAt: row.last_success_at,
    lastError: row.last_error,
    consecutiveBlocks: row.consecutive_blocks,
    blockAlertSent: Boolean(row.block_alert_sent),
    lastPollListingsCount: row.last_poll_listings_count,
    lastPollAlertsCount: row.last_poll_alerts_count,
  };
}

export class HomeFinderRepository {
  constructor(private readonly db: Database.Database) {}

  getFilters(): UserFilters {
    const row = this.db
      .prepare<[], FiltersRow>("SELECT * FROM filters WHERE id = 1")
      .get();
    if (!row) {
      throw new Error("Filters row (id = 1) is missing from database");
    }
    return mapFiltersRow(row);
  }

  updateFilters(patch: UpdateFiltersInput): UserFilters {
    const current = this.getFilters();
    const updatedAt = new Date().toISOString();

    const next: UserFilters = {
      maxMonthlyPayment:
        patch.maxMonthlyPayment !== undefined
          ? patch.maxMonthlyPayment
          : current.maxMonthlyPayment,
      interestRate:
        patch.interestRate !== undefined ? patch.interestRate : current.interestRate,
      loanType: patch.loanType !== undefined ? patch.loanType : current.loanType,
      maxHoa: patch.maxHoa !== undefined ? patch.maxHoa : current.maxHoa,
      minYearBuilt:
        patch.minYearBuilt !== undefined ? patch.minYearBuilt : current.minYearBuilt,
      minBeds: patch.minBeds !== undefined ? patch.minBeds : current.minBeds,
      paused: patch.paused !== undefined ? patch.paused : current.paused,
      updatedAt,
    };

    this.db
      .prepare(
        `
        UPDATE filters
        SET
          max_monthly_payment = ?,
          interest_rate = ?,
          loan_type = ?,
          max_hoa = ?,
          min_year_built = ?,
          min_beds = ?,
          paused = ?,
          updated_at = ?
        WHERE id = 1
      `
      )
      .run(
        next.maxMonthlyPayment,
        next.interestRate,
        next.loanType,
        next.maxHoa,
        next.minYearBuilt,
        next.minBeds,
        next.paused ? 1 : 0,
        next.updatedAt
      );

    return next;
  }

  syncRegions(regions: RegionConfig[]): void {
    const nowIso = new Date().toISOString();
    const insertStmt = this.db.prepare(
      `
      INSERT OR IGNORE INTO region_states (region_id, enabled, updated_at)
      VALUES (?, ?, ?)
    `
    );

    const runTransaction = this.db.transaction((items: RegionConfig[]) => {
      for (const region of items) {
        insertStmt.run(region.id, region.enabled ? 1 : 0, nowIso);
      }
    });

    runTransaction(regions);
  }

  getRegionEnabledMap(): Record<string, boolean> {
    const rows = this.db
      .prepare<[], RegionStateRow>("SELECT region_id, enabled, updated_at FROM region_states")
      .all();

    const map: Record<string, boolean> = {};
    for (const row of rows) {
      map[row.region_id] = Boolean(row.enabled);
    }
    return map;
  }

  isRegionEnabled(regionId: string): boolean {
    const row = this.db
      .prepare<[string], Pick<RegionStateRow, "enabled">>(
        "SELECT enabled FROM region_states WHERE region_id = ?"
      )
      .get(regionId);
    return row ? Boolean(row.enabled) : false;
  }

  setRegionEnabled(regionId: string, enabled: boolean): boolean {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `
        INSERT INTO region_states (region_id, enabled, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(region_id) DO UPDATE SET
          enabled = excluded.enabled,
          updated_at = excluded.updated_at
      `
      )
      .run(regionId, enabled ? 1 : 0, nowIso);

    return enabled;
  }

  toggleRegion(regionId: string): boolean {
    const current = this.isRegionEnabled(regionId);
    const next = !current;
    return this.setRegionEnabled(regionId, next);
  }

  upsertListing(
    listing: PropertyListing,
    nowIso: string = new Date().toISOString()
  ): UpsertListingResult {
    const existing = this.getListingById(listing.id);
    const rawJson = JSON.stringify(listing);

    if (!existing) {
      this.db
        .prepare(
          `
          INSERT INTO listings (
            id,
            redfin_id,
            region_id,
            address,
            city,
            state,
            zip,
            price,
            initial_price,
            previous_price,
            beds,
            baths,
            sqft,
            year_built,
            hoa_monthly,
            redfin_url,
            zillow_url,
            property_type,
            status,
            first_seen_at,
            last_seen_at,
            last_notified_at,
            last_notified_price,
            raw_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
        `
        )
        .run(
          listing.id,
          listing.redfinId,
          listing.regionId,
          listing.address,
          listing.city,
          listing.state,
          listing.zip,
          listing.price,
          listing.price,
          null,
          listing.beds,
          listing.baths,
          listing.sqft,
          listing.yearBuilt,
          listing.hoaMonthly,
          listing.redfinUrl,
          listing.zillowUrl,
          listing.propertyType,
          listing.status,
          nowIso,
          nowIso,
          rawJson
        );

      const record = this.getListingById(listing.id);
      if (!record) {
        throw new Error(`Failed to read back inserted listing "${listing.id}"`);
      }

      return {
        record,
        alertKind: "new",
        priceDropAmount: null,
        previousNotifiedPrice: null,
      };
    }

    let alertKind: ListingAlertKind | null = null;
    let priceDropAmount: number | null = null;
    let previousNotifiedPrice: number | null = null;
    let nextPreviousPrice = existing.previousPrice;

    if (listing.price < existing.price) {
      nextPreviousPrice = existing.price;

      if (existing.lastNotifiedPrice === null || listing.price < existing.lastNotifiedPrice) {
        const baselinePrice = existing.lastNotifiedPrice ?? existing.price;
        alertKind = "price_drop";
        priceDropAmount = baselinePrice - listing.price;
        previousNotifiedPrice = baselinePrice;
      }
    }

    this.db
      .prepare(
        `
        UPDATE listings
        SET
          redfin_id = ?,
          region_id = ?,
          address = ?,
          city = ?,
          state = ?,
          zip = ?,
          price = ?,
          previous_price = ?,
          beds = ?,
          baths = ?,
          sqft = ?,
          year_built = ?,
          hoa_monthly = ?,
          redfin_url = ?,
          zillow_url = ?,
          property_type = ?,
          status = ?,
          last_seen_at = ?,
          raw_json = ?
        WHERE id = ?
      `
      )
      .run(
        listing.redfinId,
        listing.regionId,
        listing.address,
        listing.city,
        listing.state,
        listing.zip,
        listing.price,
        nextPreviousPrice,
        listing.beds,
        listing.baths,
        listing.sqft,
        listing.yearBuilt,
        listing.hoaMonthly,
        listing.redfinUrl,
        listing.zillowUrl,
        listing.propertyType,
        listing.status,
        nowIso,
        rawJson,
        listing.id
      );

    const record = this.getListingById(listing.id);
    if (!record) {
      throw new Error(`Failed to read back updated listing "${listing.id}"`);
    }

    return {
      record,
      alertKind,
      priceDropAmount,
      previousNotifiedPrice,
    };
  }

  markNotified(
    listingId: string,
    price: number,
    nowIso: string = new Date().toISOString()
  ): void {
    this.db
      .prepare(
        `
        UPDATE listings
        SET last_notified_at = ?, last_notified_price = ?
        WHERE id = ?
      `
      )
      .run(nowIso, price, listingId);
  }

  getListingById(id: string): StoredListingRecord | null {
    const row = this.db
      .prepare<[string], ListingRow>("SELECT * FROM listings WHERE id = ?")
      .get(id);
    return row ? mapListingRow(row) : null;
  }

  countListings(): number {
    const row = this.db
      .prepare<[], { count: number }>("SELECT COUNT(*) AS count FROM listings")
      .get();
    return row?.count ?? 0;
  }

  getStatus(): BotStatusState {
    const row = this.db
      .prepare<[], BotStatusRow>("SELECT * FROM bot_status WHERE id = 1")
      .get();
    if (!row) {
      throw new Error("Bot status row (id = 1) is missing from database");
    }
    return mapBotStatusRow(row);
  }

  updateStatus(patch: Partial<BotStatusState>): BotStatusState {
    const current = this.getStatus();

    const next: BotStatusState = {
      lastPollAt: patch.lastPollAt !== undefined ? patch.lastPollAt : current.lastPollAt,
      lastSuccessAt:
        patch.lastSuccessAt !== undefined ? patch.lastSuccessAt : current.lastSuccessAt,
      lastError: patch.lastError !== undefined ? patch.lastError : current.lastError,
      consecutiveBlocks:
        patch.consecutiveBlocks !== undefined
          ? patch.consecutiveBlocks
          : current.consecutiveBlocks,
      blockAlertSent:
        patch.blockAlertSent !== undefined ? patch.blockAlertSent : current.blockAlertSent,
      lastPollListingsCount:
        patch.lastPollListingsCount !== undefined
          ? patch.lastPollListingsCount
          : current.lastPollListingsCount,
      lastPollAlertsCount:
        patch.lastPollAlertsCount !== undefined
          ? patch.lastPollAlertsCount
          : current.lastPollAlertsCount,
    };

    this.db
      .prepare(
        `
        UPDATE bot_status
        SET
          last_poll_at = ?,
          last_success_at = ?,
          last_error = ?,
          consecutive_blocks = ?,
          block_alert_sent = ?,
          last_poll_listings_count = ?,
          last_poll_alerts_count = ?
        WHERE id = 1
      `
      )
      .run(
        next.lastPollAt,
        next.lastSuccessAt,
        next.lastError,
        next.consecutiveBlocks,
        next.blockAlertSent ? 1 : 0,
        next.lastPollListingsCount,
        next.lastPollAlertsCount
      );

    return next;
  }
}
