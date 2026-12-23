import { z } from "zod";
import { calculateMortgage, evaluateListing } from "../calculator/mortgage.js";
import type { HomeFinderRepository } from "../db/repository.js";
import type { RedfinClient } from "../redfin/client.js";
import type { RegionConfig, UserFilters } from "../types.js";

export class McpToolNotFoundError extends Error {
  constructor(toolName: string) {
    super(`Unknown MCP tool: "${toolName}"`);
    this.name = "McpToolNotFoundError";
  }
}

export class McpInvalidParamsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "McpInvalidParamsError";
  }
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolDeps {
  repo: HomeFinderRepository;
  regions: RegionConfig[];
  redfinClient: RedfinClient;
}

const DEFAULT_TAX_RATE = 0.012;
const DEFAULT_INSURANCE_ANNUAL = 2600;

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "search_listings",
    description:
      "Search Redfin listings across enabled regions (or a specific region) and evaluate PITI + HOA affordability using active filters with optional overrides.",
    inputSchema: {
      type: "object",
      properties: {
        regionId: {
          type: "string",
          description: "Optional region id to restrict the search to one region.",
        },
        maxMonthlyPayment: {
          type: "number",
          description: "Override max monthly payment (PITI + HOA) in USD.",
        },
        interestRate: {
          type: ["number", "null"],
          description: "Override annual interest rate percentage (e.g. 6.0), or null for flexible (5.25% floor).",
        },
        loanType: {
          type: "string",
          enum: ["fha", "conventional"],
          description: "Override loan program type.",
        },
        maxHoa: {
          type: ["number", "null"],
          description: "Override maximum monthly HOA fee in USD, or null for no limit.",
        },
        minYearBuilt: {
          type: ["integer", "null"],
          description: "Override minimum year built, or null for any year.",
        },
        minBeds: {
          type: ["integer", "null"],
          description: "Override minimum bedrooms, or null for any count.",
        },
        includeRejected: {
          type: "boolean",
          description: "When true, includes non-matching listings with rejection reasons.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_filters",
    description:
      "Get the current active search filters and the enabled/disabled state of all configured regions.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "update_filters",
    description:
      "Update persistent search filters and/or region enabled states in SQLite.",
    inputSchema: {
      type: "object",
      properties: {
        maxMonthlyPayment: {
          type: "number",
          description: "Maximum monthly payment (PITI + HOA) in USD.",
        },
        interestRate: {
          type: ["number", "null"],
          description: "Simulated annual interest rate percentage, or null for flexible (5.25% floor).",
        },
        loanType: {
          type: "string",
          enum: ["fha", "conventional"],
          description: "Loan type ('fha' or 'conventional').",
        },
        maxHoa: {
          type: ["number", "null"],
          description: "Maximum monthly HOA in USD, or null for no limit.",
        },
        minYearBuilt: {
          type: ["integer", "null"],
          description: "Minimum year built, or null for no limit.",
        },
        minBeds: {
          type: ["integer", "null"],
          description: "Minimum bedrooms, or null for no limit.",
        },
        paused: {
          type: "boolean",
          description: "Pause or resume automated polling.",
        },
        regionStates: {
          type: "object",
          additionalProperties: { type: "boolean" },
          description: "Map of regionId -> enabled boolean.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "estimate_mortgage",
    description:
      "Calculate PITI + HOA monthly mortgage breakdown for a property price, with optional region tax/insurance defaults.",
    inputSchema: {
      type: "object",
      properties: {
        price: {
          type: "number",
          description: "Property purchase price in USD.",
        },
        interestRate: {
          type: "number",
          description: "Annual interest rate percentage (defaults to current filter rate).",
        },
        loanType: {
          type: "string",
          enum: ["fha", "conventional"],
          description: "Loan type (defaults to current filter loan type).",
        },
        hoaMonthly: {
          type: "number",
          description: "Monthly HOA fee in USD (defaults to 0).",
        },
        regionId: {
          type: "string",
          description: "Optional region id to pull estimatedTaxRate and estimatedInsuranceAnnual.",
        },
        estimatedTaxRate: {
          type: "number",
          description: "Annual property tax rate as a decimal (e.g. 0.012).",
        },
        estimatedInsuranceAnnual: {
          type: "number",
          description: "Annual homeowners insurance in USD.",
        },
      },
      required: ["price"],
      additionalProperties: false,
    },
  },
];

const searchListingsArgsSchema = z
  .object({
    regionId: z.string().min(1).optional(),
    maxMonthlyPayment: z.number().positive().optional(),
    interestRate: z.number().nonnegative().max(30).nullable().optional(),
    loanType: z.enum(["fha", "conventional"]).optional(),
    maxHoa: z.number().nonnegative().nullable().optional(),
    minYearBuilt: z.number().int().min(1800).max(2100).nullable().optional(),
    minBeds: z.number().int().min(0).max(20).nullable().optional(),
    includeRejected: z.boolean().optional(),
  })
  .strict();

const getFiltersArgsSchema = z.object({}).strict();

const updateFiltersArgsSchema = z
  .object({
    maxMonthlyPayment: z.number().positive().optional(),
    interestRate: z.number().nonnegative().max(30).nullable().optional(),
    loanType: z.enum(["fha", "conventional"]).optional(),
    maxHoa: z.number().nonnegative().nullable().optional(),
    minYearBuilt: z.number().int().min(1800).max(2100).nullable().optional(),
    minBeds: z.number().int().min(0).max(20).nullable().optional(),
    paused: z.boolean().optional(),
    regionStates: z.record(z.string(), z.boolean()).optional(),
  })
  .strict();

const estimateMortgageArgsSchema = z
  .object({
    price: z.number().positive(),
    interestRate: z.number().nonnegative().max(30).optional(),
    loanType: z.enum(["fha", "conventional"]).optional(),
    hoaMonthly: z.number().nonnegative().optional(),
    regionId: z.string().min(1).optional(),
    estimatedTaxRate: z.number().nonnegative().max(0.2).optional(),
    estimatedInsuranceAnnual: z.number().nonnegative().optional(),
  })
  .strict();

function parseWithSchema<T>(schema: z.ZodType<T>, rawArgs: unknown): T {
  const parsed = schema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`)
      .join("; ");
    throw new McpInvalidParamsError(`Invalid tool arguments: ${details}`);
  }
  return parsed.data;
}

function buildRegionsSummary(
  regions: RegionConfig[],
  enabledMap: Record<string, boolean>
) {
  return regions.map((region) => ({
    ...region,
    enabled: enabledMap[region.id] ?? region.enabled,
  }));
}

export async function executeMcpTool(
  name: string,
  args: unknown,
  deps: McpToolDeps
): Promise<unknown> {
  const { repo, regions, redfinClient } = deps;

  switch (name) {
    case "search_listings": {
      const input = parseWithSchema(searchListingsArgsSchema, args);
      const baseFilters = repo.getFilters();
      const enabledMap = repo.getRegionEnabledMap();

      const effectiveFilters: UserFilters = {
        ...baseFilters,
        maxMonthlyPayment:
          input.maxMonthlyPayment ?? baseFilters.maxMonthlyPayment,
        interestRate:
          input.interestRate !== undefined
            ? input.interestRate
            : baseFilters.interestRate,
        loanType: input.loanType ?? baseFilters.loanType,
        maxHoa: input.maxHoa !== undefined ? input.maxHoa : baseFilters.maxHoa,
        minYearBuilt:
          input.minYearBuilt !== undefined
            ? input.minYearBuilt
            : baseFilters.minYearBuilt,
        minBeds:
          input.minBeds !== undefined ? input.minBeds : baseFilters.minBeds,
      };

      let targetRegions: RegionConfig[];
      if (input.regionId) {
        const matched = regions.find((r) => r.id === input.regionId);
        if (!matched) {
          throw new McpInvalidParamsError(`Unknown regionId: "${input.regionId}"`);
        }
        targetRegions = [matched];
      } else {
        targetRegions = regions.filter(
          (region) => enabledMap[region.id] ?? region.enabled
        );
      }

      const evaluations = [];
      for (const region of targetRegions) {
        const listings = await redfinClient.fetchRegionListings(region);
        for (const listing of listings) {
          evaluations.push(evaluateListing(listing, region, effectiveFilters));
        }
      }

      const matching = evaluations.filter((ev) => ev.matches);
      const returned = input.includeRejected ? evaluations : matching;

      return {
        filtersUsed: effectiveFilters,
        regionsSearched: targetRegions.map((r) => r.id),
        totalFetched: evaluations.length,
        matchesCount: matching.length,
        listings: returned.map((ev) => ({
          id: ev.listing.id,
          regionId: ev.region.id,
          regionName: ev.region.name,
          address: ev.listing.address,
          city: ev.listing.city,
          state: ev.listing.state,
          zip: ev.listing.zip,
          price: ev.listing.price,
          beds: ev.listing.beds,
          baths: ev.listing.baths,
          sqft: ev.listing.sqft,
          yearBuilt: ev.listing.yearBuilt,
          hoaMonthly: ev.listing.hoaMonthly,
          redfinUrl: ev.listing.redfinUrl,
          zillowUrl: ev.listing.zillowUrl,
          matches: ev.matches,
          rejectionReasons: ev.rejectionReasons,
          estimateCurrent: ev.estimateCurrent,
          estimate525: ev.estimate525,
          estimate675: ev.estimate675,
        })),
      };
    }

    case "get_filters": {
      parseWithSchema(getFiltersArgsSchema, args);
      const filters = repo.getFilters();
      const enabledMap = repo.getRegionEnabledMap();
      return {
        filters,
        regions: buildRegionsSummary(regions, enabledMap),
      };
    }

    case "update_filters": {
      const input = parseWithSchema(updateFiltersArgsSchema, args);

      if (input.regionStates) {
        const validRegionIds = new Set(regions.map((r) => r.id));
        for (const regionId of Object.keys(input.regionStates)) {
          if (!validRegionIds.has(regionId)) {
            throw new McpInvalidParamsError(`Unknown regionId in regionStates: "${regionId}"`);
          }
        }
        for (const [regionId, enabled] of Object.entries(input.regionStates)) {
          repo.setRegionEnabled(regionId, enabled);
        }
      }

      const filters = repo.updateFilters({
        ...(input.maxMonthlyPayment !== undefined
          ? { maxMonthlyPayment: input.maxMonthlyPayment }
          : {}),
        ...(input.interestRate !== undefined
          ? { interestRate: input.interestRate }
          : {}),
        ...(input.loanType !== undefined ? { loanType: input.loanType } : {}),
        ...(input.maxHoa !== undefined ? { maxHoa: input.maxHoa } : {}),
        ...(input.minYearBuilt !== undefined
          ? { minYearBuilt: input.minYearBuilt }
          : {}),
        ...(input.minBeds !== undefined ? { minBeds: input.minBeds } : {}),
        ...(input.paused !== undefined ? { paused: input.paused } : {}),
      });

      const enabledMap = repo.getRegionEnabledMap();
      return {
        filters,
        regions: buildRegionsSummary(regions, enabledMap),
      };
    }

    case "estimate_mortgage": {
      const input = parseWithSchema(estimateMortgageArgsSchema, args);
      const currentFilters = repo.getFilters();

      let region: RegionConfig | undefined;
      if (input.regionId) {
        region = regions.find((r) => r.id === input.regionId);
        if (!region) {
          throw new McpInvalidParamsError(`Unknown regionId: "${input.regionId}"`);
        }
      }

      const interestRate =
        input.interestRate ?? currentFilters.interestRate ?? 5.25;
      const loanType = input.loanType ?? currentFilters.loanType;
      const hoaMonthly = input.hoaMonthly ?? 0;
      const estimatedTaxRate =
        input.estimatedTaxRate ?? region?.estimatedTaxRate ?? DEFAULT_TAX_RATE;
      const estimatedInsuranceAnnual =
        input.estimatedInsuranceAnnual ??
        region?.estimatedInsuranceAnnual ??
        DEFAULT_INSURANCE_ANNUAL;

      const breakdown = calculateMortgage({
        price: input.price,
        interestRate,
        loanType,
        estimatedTaxRate,
        estimatedInsuranceAnnual,
        hoaMonthly,
      });

      const estimate525 = calculateMortgage({
        price: input.price,
        interestRate: 5.25,
        loanType,
        estimatedTaxRate,
        estimatedInsuranceAnnual,
        hoaMonthly,
      });

      const estimate675 = calculateMortgage({
        price: input.price,
        interestRate: 6.75,
        loanType,
        estimatedTaxRate,
        estimatedInsuranceAnnual,
        hoaMonthly,
      });

      return {
        ...breakdown,
        regionId: region?.id ?? null,
        estimatedTaxRate,
        estimatedInsuranceAnnual,
        comparison: {
          rate525: estimate525,
          rate675: estimate675,
        },
      };
    }

    default:
      throw new McpToolNotFoundError(name);
  }
}
