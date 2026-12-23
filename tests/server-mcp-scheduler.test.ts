import path from "node:path";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { loadAppConfig } from "../src/config/env.js";
import { loadRegionsConfig } from "../src/config/regions.js";
import { HomeFinderRepository } from "../src/db/repository.js";
import { openDatabase } from "../src/db/schema.js";
import { RedfinBlockedError, RedfinClient } from "../src/redfin/client.js";
import { MonitorService, isWithinPollWindow } from "../src/scheduler/poller.js";
import { createHttpApp } from "../src/server/app.js";

function setupServerHarness(mcpAuthToken = "super-secret-mcp-token") {
  const db = openDatabase(":memory:");
  const repo = new HomeFinderRepository(db);
  const { regions } = loadRegionsConfig(
    path.resolve("/workspace/config/regions.json"),
  );
  repo.syncRegions(regions);

  const config = loadAppConfig({
    TELEGRAM_BOT_TOKEN: "",
    TELEGRAM_CHAT_ID: "",
    DB_PATH: ":memory:",
    POLL_INTERVAL_MINUTES: "45",
    TIMEZONE: "America/New_York",
    POLL_START_HOUR: "8",
    POLL_END_HOUR: "21",
    PORT: "3000",
    MCP_AUTH_TOKEN: mcpAuthToken,
    REDFIN_USE_MOCKS: "true",
  });

  const redfinClient = new RedfinClient({ useMocks: true });
  const app = createHttpApp({
    config,
    repo,
    regions,
    redfinClient,
    startedAt: Date.now() - 15_000,
  });

  return { db, repo, regions, config, redfinClient, app };
}

describe("HTTP Health & MCP Server", () => {
  it("responds 200 on GET /health with monitor telemetry", async () => {
    const { db, app } = setupServerHarness();
    try {
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: "ok",
        botPaused: false,
        consecutiveBlocks: 0,
        regionsEnabled: 9,
        totalRegions: 9,
        trackedListings: 0,
      });
      expect(typeof res.body.timestamp).toBe("string");
      expect(res.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    } finally {
      db.close();
    }
  });

  it("rejects POST /mcp with 401 when Authorization header is missing, wrong, or server token is empty", async () => {
    const { db, app } = setupServerHarness("valid-token");
    try {
      const missing = await request(app)
        .post("/mcp")
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(missing.status).toBe(401);
      expect(missing.body.error.code).toBe(-32001);

      const wrong = await request(app)
        .post("/mcp")
        .set("Authorization", "Bearer wrong-token")
        .send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      expect(wrong.status).toBe(401);
      expect(wrong.body.error.code).toBe(-32001);
    } finally {
      db.close();
    }

    const emptyTokenHarness = setupServerHarness("");
    try {
      const emptyCfg = await request(emptyTokenHarness.app)
        .post("/mcp")
        .set("Authorization", "Bearer ")
        .send({ jsonrpc: "2.0", id: 3, method: "tools/list" });
      expect(emptyCfg.status).toBe(401);

      const emptyCfgNoHeader = await request(emptyTokenHarness.app)
        .post("/mcp")
        .send({ jsonrpc: "2.0", id: 4, method: "tools/list" });
      expect(emptyCfgNoHeader.status).toBe(401);
    } finally {
      emptyTokenHarness.db.close();
    }
  });

  it("handles initialize, tools/list, and tools/call for all 4 MCP tools plus error handling", async () => {
    const { db, repo, app } = setupServerHarness("valid-mcp-token");
    const auth = "Bearer valid-mcp-token";

    try {
      const initRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({ jsonrpc: "2.0", id: 1, method: "initialize" });
      expect(initRes.status).toBe(200);
      expect(initRes.body.result.serverInfo.name).toBe("home-finder-mcp");
      expect(initRes.body.result.capabilities).toEqual({ tools: {} });

      const listRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      expect(listRes.status).toBe(200);
      const toolNames = (listRes.body.result.tools as Array<{ name: string }>).map(
        (t) => t.name,
      );
      expect(toolNames).toEqual([
        "search_listings",
        "get_filters",
        "update_filters",
        "estimate_mortgage",
      ]);

      // 1) get_filters
      const getFiltersRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "get_filters", arguments: {} },
        });
      expect(getFiltersRes.status).toBe(200);
      expect(getFiltersRes.body.result.structuredContent.filters.maxMonthlyPayment).toBe(
        3200,
      );
      expect(getFiltersRes.body.result.structuredContent.regions).toHaveLength(9);

      // 2) update_filters
      const updateFiltersRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "update_filters",
            arguments: {
              maxMonthlyPayment: 3400,
              loanType: "conventional",
              maxHoa: 200,
              regionStates: { ocoee: false },
            },
          },
        });
      expect(updateFiltersRes.status).toBe(200);
      expect(updateFiltersRes.body.result.structuredContent.filters).toMatchObject({
        maxMonthlyPayment: 3400,
        loanType: "conventional",
        maxHoa: 200,
      });
      expect(repo.isRegionEnabled("ocoee")).toBe(false);

      // 3) search_listings
      const searchRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "search_listings",
            arguments: {
              regionId: "clermont-minneola",
              includeRejected: true,
            },
          },
        });
      expect(searchRes.status).toBe(200);
      const searchOut = searchRes.body.result.structuredContent;
      expect(searchOut.regionsSearched).toEqual(["clermont-minneola"]);
      expect(searchOut.totalFetched).toBe(3);
      expect(searchOut.listings).toHaveLength(3);

      // 4) estimate_mortgage
      const estimateRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: {
            name: "estimate_mortgage",
            arguments: {
              price: 380000,
              regionId: "clermont-minneola",
              hoaMonthly: 100,
            },
          },
        });
      expect(estimateRes.status).toBe(200);
      const estimateOut = estimateRes.body.result.structuredContent;
      expect(estimateOut.regionId).toBe("clermont-minneola");
      expect(estimateOut.estimatedTaxRate).toBe(0.0112);
      expect(estimateOut.comparison.rate525.interestRate).toBe(5.25);
      expect(estimateOut.comparison.rate675.interestRate).toBe(6.75);

      // Invalid tool -> -32601
      const unknownToolRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 7,
          method: "tools/call",
          params: { name: "non_existent_tool", arguments: {} },
        });
      expect(unknownToolRes.status).toBe(200);
      expect(unknownToolRes.body.error.code).toBe(-32601);

      // Invalid params -> -32602
      const invalidParamsRes = await request(app)
        .post("/mcp")
        .set("Authorization", auth)
        .send({
          jsonrpc: "2.0",
          id: 8,
          method: "tools/call",
          params: {
            name: "estimate_mortgage",
            arguments: { price: -500 },
          },
        });
      expect(invalidParamsRes.status).toBe(200);
      expect(invalidParamsRes.body.error.code).toBe(-32602);
    } finally {
      db.close();
    }
  });
});

describe("Scheduler Poll Window & MonitorService", () => {
  it("evaluates America/New_York poll window boundaries (08:00 inclusive to 21:00 exclusive)", () => {
    const tz = "America/New_York";
    // January 15, 2026 is EST (UTC-5)
    expect(isWithinPollWindow(new Date("2026-01-15T12:59:00Z"), tz, 8, 21)).toBe(false); // 07:59
    expect(isWithinPollWindow(new Date("2026-01-15T13:00:00Z"), tz, 8, 21)).toBe(true); // 08:00
    expect(isWithinPollWindow(new Date("2026-01-15T19:30:00Z"), tz, 8, 21)).toBe(true); // 14:30
    expect(isWithinPollWindow(new Date("2026-01-16T01:59:00Z"), tz, 8, 21)).toBe(true); // 20:59
    expect(isWithinPollWindow(new Date("2026-01-16T02:00:00Z"), tz, 8, 21)).toBe(false); // 21:00
  });

  it("skips when paused or outside window unless manual is true", async () => {
    const db = openDatabase(":memory:");
    try {
      const repo = new HomeFinderRepository(db);
      const { regions } = loadRegionsConfig(
        path.resolve("/workspace/config/regions.json"),
      );
      repo.syncRegions(regions);

      const monitor = new MonitorService({
        repo,
        regions,
        redfinClient: new RedfinClient({ useMocks: true }),
        timezone: "America/New_York",
        pollStartHour: 8,
        pollEndHour: 21,
        pollIntervalMinutes: 45,
        regionDelayMs: 0,
        sleepFn: async () => {},
      });

      // Outside window (07:59 EST)
      const outsideRes = await monitor.runOnce({
        now: new Date("2026-01-15T12:59:00Z"),
      });
      expect(outsideRes.skipped).toBe(true);
      expect(outsideRes.reason).toBe("outside_window");
      expect(outsideRes.regionsPolled).toBe(0);

      // Paused inside window (14:30 EST)
      repo.updateFilters({ paused: true });
      const pausedRes = await monitor.runOnce({
        now: new Date("2026-01-15T19:30:00Z"),
      });
      expect(pausedRes.skipped).toBe(true);
      expect(pausedRes.reason).toBe("paused");
      expect(pausedRes.regionsPolled).toBe(0);

      // Manual run overrides both paused and outside window
      const manualRes = await monitor.runOnce({
        manual: true,
        now: new Date("2026-01-15T12:59:00Z"),
      });
      expect(manualRes.skipped).toBe(false);
      expect(manualRes.regionsPolled).toBe(9);
      expect(manualRes.listingsFetched).toBe(12);
    } finally {
      db.close();
    }
  });

  it("triggers onPersistentBlock after 2 consecutive blocked cycles and resets on next successful poll", async () => {
    const db = openDatabase(":memory:");
    try {
      const repo = new HomeFinderRepository(db);
      const { regions } = loadRegionsConfig(
        path.resolve("/workspace/config/regions.json"),
      );
      repo.syncRegions(regions);

      let shouldBlock = true;
      const fakeClient = {
        fetchRegionListings: vi.fn(async (region) => {
          if (shouldBlock) {
            throw new RedfinBlockedError(403, region.id);
          }
          return [];
        }),
      } as unknown as RedfinClient;

      const onPersistentBlock = vi.fn();

      const monitor = new MonitorService({
        repo,
        regions,
        redfinClient: fakeClient,
        timezone: "America/New_York",
        pollStartHour: 8,
        pollEndHour: 21,
        pollIntervalMinutes: 45,
        regionDelayMs: 0,
        sleepFn: async () => {},
        onPersistentBlock,
      });

      const insideWindow = new Date("2026-01-15T19:30:00Z");

      // 1st block -> consecutiveBlocks = 1, no persistent alert yet
      const block1 = await monitor.runOnce({ now: insideWindow });
      expect(block1.blocked).toBe(true);
      expect(block1.status.consecutiveBlocks).toBe(1);
      expect(block1.status.blockAlertSent).toBe(false);
      expect(onPersistentBlock).not.toHaveBeenCalled();

      // 2nd block -> consecutiveBlocks = 2, persistent alert sent once
      const block2 = await monitor.runOnce({ now: insideWindow });
      expect(block2.blocked).toBe(true);
      expect(block2.status.consecutiveBlocks).toBe(2);
      expect(block2.status.blockAlertSent).toBe(true);
      expect(onPersistentBlock).toHaveBeenCalledTimes(1);
      expect(onPersistentBlock).toHaveBeenCalledWith(
        expect.any(RedfinBlockedError),
        2,
      );

      // 3rd block -> consecutiveBlocks = 3, alert not duplicated
      const block3 = await monitor.runOnce({ now: insideWindow });
      expect(block3.status.consecutiveBlocks).toBe(3);
      expect(onPersistentBlock).toHaveBeenCalledTimes(1);

      // Next poll succeeds -> counters reset
      shouldBlock = false;
      const success = await monitor.runOnce({ now: insideWindow });
      expect(success.blocked).toBe(false);
      expect(success.regionsPolled).toBe(9);
      expect(success.status.consecutiveBlocks).toBe(0);
      expect(success.status.blockAlertSent).toBe(false);
      expect(success.status.lastError).toBeNull();
      expect(success.status.lastSuccessAt).toBe(insideWindow.toISOString());
    } finally {
      db.close();
    }
  });
});
