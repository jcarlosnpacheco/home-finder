import { describe, expect, it } from "vitest";
import {
  calculateMortgage,
  evaluateListing,
  formatUsd,
} from "../src/calculator/mortgage.js";
import type { PropertyListing, RegionConfig, UserFilters } from "../src/types.js";

function makeRegion(overrides: Partial<RegionConfig> = {}): RegionConfig {
  return {
    id: "clermont-minneola",
    name: "Clermont Norte / Minneola",
    poly: "28.535 -81.815,28.535 -81.690,28.620 -81.690,28.620 -81.815,28.535 -81.815",
    state: "FL",
    county: "Lake",
    estimatedTaxRate: 0.0112,
    estimatedInsuranceAnnual: 2450,
    enabled: true,
    ...overrides,
  };
}

function makeListing(overrides: Partial<PropertyListing> = {}): PropertyListing {
  return {
    id: "redfin-10100101",
    redfinId: "10100101",
    mlsId: "O6241101",
    regionId: "clermont-minneola",
    address: "1245 Citrus Ridge Dr",
    city: "Clermont",
    state: "FL",
    zip: "34711",
    price: 380000,
    beds: 4,
    baths: 2.5,
    sqft: 2080,
    yearBuilt: 2018,
    hoaMonthly: 65,
    redfinUrl: "https://www.redfin.com/FL/Clermont/1245-Citrus-Ridge-Dr-34711/home/10100101",
    zillowUrl: "https://www.zillow.com/homes/1245-Citrus-Ridge-Dr-Clermont-FL-34711_rb/",
    propertyType: "Single Family Residential",
    status: "Active",
    latitude: 28.5661,
    longitude: -81.7682,
    daysOnMarket: 4,
    ...overrides,
  };
}

function makeFilters(overrides: Partial<UserFilters> = {}): UserFilters {
  return {
    maxMonthlyPayment: 3200,
    interestRate: 6.0,
    loanType: "fha",
    maxHoa: null,
    minYearBuilt: 2005,
    minBeds: null,
    paused: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("Mortgage Calculator", () => {
  it("calculates exact FHA PITI + HOA breakdown with 3.5% down and 1.75% financed UFMIP", () => {
    const result = calculateMortgage({
      price: 400000,
      interestRate: 6.0,
      loanType: "fha",
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2400,
      hoaMonthly: 100,
    });

    // 3.5% down = 14,000; base loan = 386,000
    // UFMIP 1.75% of 386,000 = 6,755; financed loan = 392,755
    // P&I on 392,755 @ 6.0% for 360 months:
    // r = 0.005, (1.005)^360 = 6.02257521226... -> 2354.7646... -> P&I = 2354.76
    // Monthly MIP = 386,000 * 0.0055 / 12 = 176.92
    // Monthly tax = 400,000 * 0.012 / 12 = 400
    // Monthly insurance = 2400 / 12 = 200
    // HOA = 100
    // Total = 2354.76 + 176.92 + 400 + 200 + 100 = 3231.68
    expect(result.loanType).toBe("fha");
    expect(result.downPaymentPercent).toBe(0.035);
    expect(result.downPaymentAmount).toBe(14000);
    expect(result.baseLoanAmount).toBe(386000);
    expect(result.upfrontMipAmount).toBe(6755);
    expect(result.financedLoanAmount).toBe(392755);
    expect(result.principalAndInterest).toBe(2354.76);
    expect(result.monthlyMortgageInsurance).toBe(176.92);
    expect(result.monthlyPropertyTax).toBe(400);
    expect(result.monthlyInsurance).toBe(200);
    expect(result.hoaMonthly).toBe(100);
    expect(result.totalMonthlyPayment).toBe(3231.68);
  });

  it("calculates exact Conventional PITI + HOA breakdown with 3% down, 0 UFMIP, default and custom PMI", () => {
    const defaultPmi = calculateMortgage({
      price: 400000,
      interestRate: 6.0,
      loanType: "conventional",
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2400,
      hoaMonthly: 100,
    });

    // 3% down = 12,000; base loan = 388,000; financed = 388,000
    // P&I on 388,000 @ 6.0% for 360 months = 2326.26
    // Default PMI 0.50%/yr on 388,000 = 161.67
    // Tax = 400, Ins = 200, HOA = 100
    // Total = 2326.26 + 161.67 + 400 + 200 + 100 = 3187.93
    expect(defaultPmi.loanType).toBe("conventional");
    expect(defaultPmi.downPaymentPercent).toBe(0.03);
    expect(defaultPmi.downPaymentAmount).toBe(12000);
    expect(defaultPmi.baseLoanAmount).toBe(388000);
    expect(defaultPmi.upfrontMipAmount).toBe(0);
    expect(defaultPmi.financedLoanAmount).toBe(388000);
    expect(defaultPmi.principalAndInterest).toBe(2326.26);
    expect(defaultPmi.monthlyMortgageInsurance).toBe(161.67);
    expect(defaultPmi.monthlyPropertyTax).toBe(400);
    expect(defaultPmi.monthlyInsurance).toBe(200);
    expect(defaultPmi.hoaMonthly).toBe(100);
    expect(defaultPmi.totalMonthlyPayment).toBe(3187.93);

    const customPmi = calculateMortgage({
      price: 400000,
      interestRate: 6.0,
      loanType: "conventional",
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2400,
      hoaMonthly: 100,
      conventionalPmiRateAnnual: 0.0085,
    });

    // Custom PMI 0.85%/yr on 388,000 = 388000 * 0.0085 / 12 = 274.83
    expect(customPmi.monthlyMortgageInsurance).toBe(274.83);
    expect(customPmi.totalMonthlyPayment).toBe(3301.09);
  });

  it("reflects different county tax rates and insurance estimates for the same $380,000 house", () => {
    const lakeCounty = calculateMortgage({
      price: 380000,
      interestRate: 6.0,
      loanType: "fha",
      estimatedTaxRate: 0.0112,
      estimatedInsuranceAnnual: 2450,
      hoaMonthly: 0,
    });

    const orangeCounty = calculateMortgage({
      price: 380000,
      interestRate: 6.0,
      loanType: "fha",
      estimatedTaxRate: 0.0124,
      estimatedInsuranceAnnual: 2700,
      hoaMonthly: 0,
    });

    // Tax diff: 380,000 * (0.0124 - 0.0112) / 12 = 38.00
    // Ins diff: (2700 - 2450) / 12 = 20.83
    expect(lakeCounty.monthlyPropertyTax).toBe(354.67);
    expect(lakeCounty.monthlyInsurance).toBe(204.17);
    expect(orangeCounty.monthlyPropertyTax).toBe(392.67);
    expect(orangeCounty.monthlyInsurance).toBe(225);
    expect(orangeCounty.principalAndInterest).toBe(lakeCounty.principalAndInterest);
    expect(orangeCounty.totalMonthlyPayment - lakeCounty.totalMonthlyPayment).toBeCloseTo(
      58.83,
      2,
    );
  });

  it("adds HOA dollar-for-dollar to total monthly payment", () => {
    const lowHoa = calculateMortgage({
      price: 350000,
      interestRate: 6.0,
      loanType: "fha",
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2400,
      hoaMonthly: 40,
    });

    const highHoa = calculateMortgage({
      price: 350000,
      interestRate: 6.0,
      loanType: "fha",
      estimatedTaxRate: 0.012,
      estimatedInsuranceAnnual: 2400,
      hoaMonthly: 290,
    });

    expect(highHoa.hoaMonthly - lowHoa.hoaMonthly).toBe(250);
    expect(highHoa.totalMonthlyPayment - lowHoa.totalMonthlyPayment).toBeCloseTo(250, 2);
  });

  it("handles 0% interest rate and rejects invalid prices", () => {
    const zeroRate = calculateMortgage({
      price: 360000,
      interestRate: 0,
      loanType: "conventional",
      estimatedTaxRate: 0.01,
      estimatedInsuranceAnnual: 1200,
      hoaMonthly: -50,
    });

    // 3% down = 10,800; financed = 349,200; / 360 = 970
    expect(zeroRate.principalAndInterest).toBe(970);
    expect(zeroRate.hoaMonthly).toBe(0);

    expect(() =>
      calculateMortgage({
        price: -100,
        interestRate: 6,
        loanType: "fha",
        estimatedTaxRate: 0.01,
        estimatedInsuranceAnnual: 1200,
        hoaMonthly: 0,
      }),
    ).toThrow(/Invalid property price/);

    expect(() =>
      calculateMortgage({
        price: Number.NaN,
        interestRate: 6,
        loanType: "fha",
        estimatedTaxRate: 0.01,
        estimatedInsuranceAnnual: 1200,
        hoaMonthly: 0,
      }),
    ).toThrow(/Invalid property price/);
  });

  it("formats USD amounts cleanly", () => {
    expect(formatUsd(3200)).toBe("$3,200");
    expect(formatUsd(3231.69, 2)).toBe("$3,231.69");
    expect(formatUsd(-0)).toBe("$0");
  });

  it("uses 5.25% floor when interestRate is null (flexible rate filter)", () => {
    const baseRegion = {
      id: "clermont-south",
      name: "Clermont Sul",
      poly: "28.44 -81.79,28.44 -81.66,28.535 -81.66,28.535 -81.79,28.44 -81.79",
      state: "FL",
      county: "Lake",
      estimatedTaxRate: 0.0112,
      estimatedInsuranceAnnual: 2450,
      enabled: true,
    };
    const listing = {
      id: "flex-1",
      redfinId: "flex-1",
      mlsId: "MLS-1",
      regionId: "clermont-south",
      address: "6894 Creek Falls Aly",
      city: "Clermont",
      state: "FL",
      zip: "34714",
      price: 460690,
      beds: 3,
      baths: 2,
      sqft: 1715,
      yearBuilt: 2026,
      hoaMonthly: 0,
      redfinUrl: "https://www.redfin.com/FL/Clermont/6894-Creek-Falls-Aly-34711/home/207448638",
      zillowUrl: "https://www.zillow.com/homes/6894-Creek-Falls-Aly-Clermont-FL-34714_rb/",
      propertyType: "Single Family Residential",
      status: "Active",
      latitude: 28.447,
      longitude: -81.698,
      daysOnMarket: 1,
    };

    const strict60 = evaluateListing(listing, baseRegion, {
      maxMonthlyPayment: 3400,
      interestRate: 6.0,
      loanType: "fha",
      maxHoa: null,
      minYearBuilt: 2020,
      minBeds: null,
      paused: false,
      updatedAt: new Date().toISOString(),
    });
    expect(strict60.matches).toBe(false);

    const flexible = evaluateListing(listing, baseRegion, {
      maxMonthlyPayment: 3400,
      interestRate: null,
      loanType: "fha",
      maxHoa: null,
      minYearBuilt: 2020,
      minBeds: null,
      paused: false,
      updatedAt: new Date().toISOString(),
    });
    expect(flexible.matches).toBe(true);
    expect(flexible.estimateCurrent.interestRate).toBe(5.25);
    expect(flexible.estimateCurrent.totalMonthlyPayment).toBeLessThanOrEqual(3400);
  });

  it("allows New Construction listings with null yearBuilt under minYearBuilt filter", () => {
    const region = {
      id: "clermont-south",
      name: "Clermont Sul",
      poly: "28.44 -81.79,28.44 -81.66,28.535 -81.66,28.535 -81.79,28.44 -81.79",
      state: "FL",
      county: "Lake",
      estimatedTaxRate: 0.0112,
      estimatedInsuranceAnnual: 2450,
      enabled: true,
    };
    const newPlan = {
      id: "plan-1",
      redfinId: "plan-1",
      mlsId: "MLS-PLAN",
      regionId: "clermont-south",
      address: "Contour Plan",
      city: "Clermont",
      state: "FL",
      zip: "34714",
      price: 404990,
      beds: 3,
      baths: 2,
      sqft: 1500,
      yearBuilt: null,
      hoaMonthly: 0,
      redfinUrl: "https://www.redfin.com/FL/Clermont/Clermont/Contour/home/123",
      zillowUrl: "https://www.zillow.com/homes/Contour-Plan-Clermont-FL-34714_rb/",
      propertyType: "Single Family Residential",
      status: "Active",
      isNewConstruction: true,
      latitude: 28.45,
      longitude: -81.7,
      daysOnMarket: 10,
    };
    const filters = {
      maxMonthlyPayment: 3400,
      interestRate: 5.25,
      loanType: "fha" as const,
      maxHoa: null,
      minYearBuilt: 2020,
      minBeds: null,
      paused: false,
      updatedAt: new Date().toISOString(),
    };

    expect(evaluateListing(newPlan, region, filters).matches).toBe(true);
    expect(
      evaluateListing({ ...newPlan, isNewConstruction: false }, region, filters).matches,
    ).toBe(false);
  });
});

describe("Listing Evaluation & Filtering Rules", () => {
  it("allows a cheaper house with high HOA ($280/mo) when maxHoa is null and total <= maxMonthlyPayment", () => {
    const region = makeRegion();
    const cheapHighHoaHouse = makeListing({
      price: 315000,
      hoaMonthly: 280,
      yearBuilt: 2012,
      beds: 3,
    });
    const filters = makeFilters({
      maxMonthlyPayment: 3200,
      interestRate: 6.0,
      loanType: "fha",
      maxHoa: null,
    });

    const evaluation = evaluateListing(cheapHighHoaHouse, region, filters);

    expect(evaluation.estimateCurrent.totalMonthlyPayment).toBeLessThanOrEqual(3200);
    expect(evaluation.estimate525.interestRate).toBe(5.25);
    expect(evaluation.estimate675.interestRate).toBe(6.75);
    expect(evaluation.matches).toBe(true);
    expect(evaluation.rejectionReasons).toEqual([]);
  });

  it("rejects the same high-HOA house when explicit maxHoa cap is set (e.g. maxHoa === 200)", () => {
    const region = makeRegion();
    const cheapHighHoaHouse = makeListing({
      price: 315000,
      hoaMonthly: 280,
    });
    const filters = makeFilters({
      maxMonthlyPayment: 3200,
      maxHoa: 200,
    });

    const evaluation = evaluateListing(cheapHighHoaHouse, region, filters);

    expect(evaluation.estimateCurrent.totalMonthlyPayment).toBeLessThanOrEqual(3200);
    expect(evaluation.matches).toBe(false);
    expect(evaluation.rejectionReasons).toHaveLength(1);
    expect(evaluation.rejectionReasons[0]).toContain("Monthly HOA $280 exceeds max $200");
  });

  it("rejects when total monthly payment exceeds maxMonthlyPayment", () => {
    const region = makeRegion();
    const expensiveHouse = makeListing({
      price: 460000,
      hoaMonthly: 150,
    });
    const filters = makeFilters({
      maxMonthlyPayment: 3200,
      maxHoa: null,
    });

    const evaluation = evaluateListing(expensiveHouse, region, filters);

    expect(evaluation.estimateCurrent.totalMonthlyPayment).toBeGreaterThan(3200);
    expect(evaluation.matches).toBe(false);
    expect(evaluation.rejectionReasons[0]).toContain("exceeds max $3,200");
  });

  it("enforces minYearBuilt and minBeds filters including null metadata values", () => {
    const region = makeRegion();

    const oldSmallHouse = makeListing({
      price: 300000,
      hoaMonthly: 0,
      yearBuilt: 1998,
      beds: 2,
    });
    const filters = makeFilters({
      maxMonthlyPayment: 3200,
      minYearBuilt: 2005,
      minBeds: 3,
    });

    const rejectedKnown = evaluateListing(oldSmallHouse, region, filters);
    expect(rejectedKnown.matches).toBe(false);
    expect(rejectedKnown.rejectionReasons).toEqual([
      "Year built 1998 is before minimum 2005",
      "2 beds is below minimum 3",
    ]);

    const unknownSpecsHouse = makeListing({
      price: 300000,
      hoaMonthly: 0,
      yearBuilt: null,
      beds: null,
    });

    const rejectedUnknown = evaluateListing(unknownSpecsHouse, region, filters);
    expect(rejectedUnknown.matches).toBe(false);
    expect(rejectedUnknown.rejectionReasons).toEqual([
      "Year built unknown (minimum 2005)",
      "Bedrooms unknown (minimum 3)",
    ]);

    const relaxed = evaluateListing(
      unknownSpecsHouse,
      region,
      makeFilters({ minYearBuilt: null, minBeds: null }),
    );
    expect(relaxed.matches).toBe(true);
  });
});
