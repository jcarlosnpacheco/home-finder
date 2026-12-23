import type {
  ListingEvaluation,
  MortgageBreakdown,
  MortgageEstimateInput,
  PropertyListing,
  RegionConfig,
  UserFilters,
} from "../types.js";

const AMORTIZATION_MONTHS = 360;
const FHA_DOWN_PAYMENT_PERCENT = 0.035;
const FHA_UPFRONT_MIP_RATE = 0.0175;
const FHA_ANNUAL_MIP_RATE = 0.0055;
const CONVENTIONAL_DOWN_PAYMENT_PERCENT = 0.03;
const DEFAULT_CONVENTIONAL_PMI_RATE = 0.005;

function round2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function calculateMonthlyPrincipalAndInterest(
  principal: number,
  annualRatePercent: number,
): number {
  if (principal <= 0) {
    return 0;
  }
  if (annualRatePercent <= 0) {
    return round2(principal / AMORTIZATION_MONTHS);
  }
  const monthlyRate = annualRatePercent / 100 / 12;
  const growthFactor = Math.pow(1 + monthlyRate, AMORTIZATION_MONTHS);
  return round2(
    (principal * monthlyRate * growthFactor) / (growthFactor - 1),
  );
}

export function calculateMortgage(
  input: MortgageEstimateInput,
): MortgageBreakdown {
  const {
    price,
    interestRate,
    loanType,
    estimatedTaxRate,
    estimatedInsuranceAnnual,
  } = input;

  if (
    typeof price !== "number" ||
    Number.isNaN(price) ||
    !Number.isFinite(price) ||
    price < 0
  ) {
    throw new Error(`Invalid property price: ${price}`);
  }

  let downPaymentPercent: number;
  let downPaymentAmount: number;
  let baseLoanAmount: number;
  let upfrontMipAmount: number;
  let financedLoanAmount: number;
  let monthlyMortgageInsurance: number;

  if (loanType === "fha") {
    downPaymentPercent = FHA_DOWN_PAYMENT_PERCENT;
    downPaymentAmount = round2(price * downPaymentPercent);
    baseLoanAmount = round2(price - downPaymentAmount);
    upfrontMipAmount = round2(baseLoanAmount * FHA_UPFRONT_MIP_RATE);
    financedLoanAmount = round2(baseLoanAmount + upfrontMipAmount);
    monthlyMortgageInsurance = round2(
      (baseLoanAmount * FHA_ANNUAL_MIP_RATE) / 12,
    );
  } else {
    downPaymentPercent = CONVENTIONAL_DOWN_PAYMENT_PERCENT;
    downPaymentAmount = round2(price * downPaymentPercent);
    baseLoanAmount = round2(price - downPaymentAmount);
    upfrontMipAmount = 0;
    financedLoanAmount = round2(baseLoanAmount);
    const pmiRate =
      input.conventionalPmiRateAnnual ?? DEFAULT_CONVENTIONAL_PMI_RATE;
    monthlyMortgageInsurance = round2((baseLoanAmount * pmiRate) / 12);
  }

  const principalAndInterest = calculateMonthlyPrincipalAndInterest(
    financedLoanAmount,
    interestRate,
  );
  const monthlyPropertyTax = round2((price * estimatedTaxRate) / 12);
  const monthlyInsurance = round2(estimatedInsuranceAnnual / 12);
  const hoaMonthly = round2(Math.max(0, input.hoaMonthly));
  const totalMonthlyPayment = round2(
    principalAndInterest +
      monthlyMortgageInsurance +
      monthlyPropertyTax +
      monthlyInsurance +
      hoaMonthly,
  );

  return {
    loanType,
    price,
    interestRate,
    downPaymentPercent,
    downPaymentAmount,
    baseLoanAmount,
    upfrontMipAmount,
    financedLoanAmount,
    principalAndInterest,
    monthlyMortgageInsurance,
    monthlyPropertyTax,
    monthlyInsurance,
    hoaMonthly,
    totalMonthlyPayment,
  };
}

export function evaluateListing(
  listing: PropertyListing,
  region: RegionConfig,
  filters: UserFilters,
): ListingEvaluation {
  const buildEstimate = (interestRate: number): MortgageBreakdown =>
    calculateMortgage({
      price: listing.price,
      interestRate,
      loanType: filters.loanType,
      estimatedTaxRate: region.estimatedTaxRate,
      estimatedInsuranceAnnual: region.estimatedInsuranceAnnual,
      hoaMonthly: listing.hoaMonthly,
    });

  const effectiveRate = filters.interestRate ?? 5.25;
  const estimateCurrent = buildEstimate(effectiveRate);
  const estimate525 = buildEstimate(5.25);
  const estimate675 = buildEstimate(6.75);

  const rejectionReasons: string[] = [];

  if (estimateCurrent.totalMonthlyPayment > filters.maxMonthlyPayment) {
    rejectionReasons.push(
      `Estimated monthly payment ${formatUsd(estimateCurrent.totalMonthlyPayment)} exceeds max ${formatUsd(filters.maxMonthlyPayment)}`,
    );
  }

  if (filters.maxHoa !== null && listing.hoaMonthly > filters.maxHoa) {
    rejectionReasons.push(
      `Monthly HOA ${formatUsd(listing.hoaMonthly)} exceeds max ${formatUsd(filters.maxHoa)}`,
    );
  }

  if (filters.minYearBuilt !== null) {
    if (listing.yearBuilt === null) {
      if (!listing.isNewConstruction) {
        rejectionReasons.push(
          `Year built unknown (minimum ${filters.minYearBuilt})`,
        );
      }
    } else if (listing.yearBuilt < filters.minYearBuilt) {
      rejectionReasons.push(
        `Year built ${listing.yearBuilt} is before minimum ${filters.minYearBuilt}`,
      );
    }
  }

  if (
    filters.minBeds !== null &&
    (listing.beds === null || listing.beds < filters.minBeds)
  ) {
    rejectionReasons.push(
      listing.beds === null
        ? `Bedrooms unknown (minimum ${filters.minBeds})`
        : `${listing.beds} beds is below minimum ${filters.minBeds}`,
    );
  }

  return {
    listing,
    region,
    estimateCurrent,
    estimate525,
    estimate675,
    matches: rejectionReasons.length === 0,
    rejectionReasons,
  };
}

export function formatUsd(amount: number, decimals = 0): string {
  const normalized = amount === 0 ? 0 : amount;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(normalized);
}
