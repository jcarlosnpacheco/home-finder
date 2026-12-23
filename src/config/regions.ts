import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type {
  RawRegionConfig,
  RegionConfig,
  RegionDefaults,
  RegionsFile,
} from "../types.js";

const DEFAULT_TAX_RATE = 0.012;
const DEFAULT_INSURANCE_ANNUAL = 2600;

const regionDefaultsSchema = z.object({
  estimatedTaxRate: z.number().nonnegative().default(DEFAULT_TAX_RATE),
  estimatedInsuranceAnnual: z.number().nonnegative().default(DEFAULT_INSURANCE_ANNUAL),
});

const rawRegionSchema = z
  .object({
    id: z.string().min(1, "Region id is required"),
    name: z.string().min(1, "Region name is required"),
    redfinRegionId: z.string().min(1).optional(),
    redfinRegionType: z.number().int().positive().optional(),
    poly: z.string().min(1).optional(),
    state: z.string().min(1, "Region state is required"),
    county: z.string().min(1, "Region county is required"),
    estimatedTaxRate: z.number().nonnegative().optional(),
    estimatedInsuranceAnnual: z.number().nonnegative().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((region) => Boolean(region.redfinRegionId || region.poly), {
    message: "Region must specify either redfinRegionId or poly",
  });

const regionsFileSchema = z
  .object({
    defaults: regionDefaultsSchema.default({
      estimatedTaxRate: DEFAULT_TAX_RATE,
      estimatedInsuranceAnnual: DEFAULT_INSURANCE_ANNUAL,
    }),
    regions: z.array(rawRegionSchema),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    data.regions.forEach((region, index) => {
      if (seen.has(region.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate region id: "${region.id}"`,
          path: ["regions", index, "id"],
        });
      }
      seen.add(region.id);
    });
  });

export function resolveRegionConfig(
  raw: RawRegionConfig,
  defaults?: RegionDefaults
): RegionConfig {
  const effectiveDefaults: RegionDefaults = {
    estimatedTaxRate: defaults?.estimatedTaxRate ?? DEFAULT_TAX_RATE,
    estimatedInsuranceAnnual: defaults?.estimatedInsuranceAnnual ?? DEFAULT_INSURANCE_ANNUAL,
  };

  return {
    id: raw.id,
    name: raw.name,
    ...(raw.redfinRegionId !== undefined ? { redfinRegionId: raw.redfinRegionId } : {}),
    ...(raw.redfinRegionType !== undefined ? { redfinRegionType: raw.redfinRegionType } : {}),
    ...(raw.poly !== undefined ? { poly: raw.poly } : {}),
    state: raw.state,
    county: raw.county,
    estimatedTaxRate: raw.estimatedTaxRate ?? effectiveDefaults.estimatedTaxRate,
    estimatedInsuranceAnnual:
      raw.estimatedInsuranceAnnual ?? effectiveDefaults.estimatedInsuranceAnnual,
    enabled: raw.enabled ?? true,
  };
}

export function loadRegionsConfig(filePath?: string): RegionsFile {
  const resolvedPath = filePath
    ? path.resolve(filePath)
    : path.resolve(process.cwd(), "config/regions.json");

  const rawJson = fs.readFileSync(resolvedPath, "utf8");
  const parsedJson: unknown = JSON.parse(rawJson);
  const validated = regionsFileSchema.parse(parsedJson);

  return {
    defaults: validated.defaults,
    regions: validated.regions.map((region) =>
      resolveRegionConfig(region, validated.defaults)
    ),
  };
}
