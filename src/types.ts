export type LoanType = "fha" | "conventional";

export interface RegionDefaults {
  estimatedTaxRate: number;
  estimatedInsuranceAnnual: number;
}

export interface RawRegionConfig {
  id: string;
  name: string;
  redfinRegionId?: string;
  redfinRegionType?: number;
  poly?: string;
  state: string;
  county: string;
  estimatedTaxRate?: number;
  estimatedInsuranceAnnual?: number;
  enabled?: boolean;
}

export interface RegionConfig {
  id: string;
  name: string;
  redfinRegionId?: string;
  redfinRegionType?: number;
  poly?: string;
  state: string;
  county: string;
  estimatedTaxRate: number;
  estimatedInsuranceAnnual: number;
  enabled: boolean;
}

export interface RegionsFile {
  defaults: RegionDefaults;
  regions: RegionConfig[];
}

export interface PropertyListing {
  id: string;
  redfinId: string | null;
  mlsId: string | null;
  regionId: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  hoaMonthly: number;
  redfinUrl: string;
  zillowUrl: string;
  propertyType: string;
  status: string;
  isNewConstruction?: boolean;
  latitude: number | null;
  longitude: number | null;
  daysOnMarket: number | null;
}

export interface UserFilters {
  maxMonthlyPayment: number;
  interestRate: number | null;
  loanType: LoanType;
  maxHoa: number | null;
  minYearBuilt: number | null;
  minBeds: number | null;
  paused: boolean;
  updatedAt: string;
}

export interface UpdateFiltersInput {
  maxMonthlyPayment?: number;
  interestRate?: number | null;
  loanType?: LoanType;
  maxHoa?: number | null;
  minYearBuilt?: number | null;
  minBeds?: number | null;
  paused?: boolean;
}

export interface MortgageEstimateInput {
  price: number;
  interestRate: number;
  loanType: LoanType;
  estimatedTaxRate: number;
  estimatedInsuranceAnnual: number;
  hoaMonthly: number;
  conventionalPmiRateAnnual?: number;
}

export interface MortgageBreakdown {
  loanType: LoanType;
  price: number;
  interestRate: number;
  downPaymentPercent: number;
  downPaymentAmount: number;
  baseLoanAmount: number;
  upfrontMipAmount: number;
  financedLoanAmount: number;
  principalAndInterest: number;
  monthlyMortgageInsurance: number;
  monthlyPropertyTax: number;
  monthlyInsurance: number;
  hoaMonthly: number;
  totalMonthlyPayment: number;
}

export interface StoredListingRecord {
  id: string;
  redfinId: string | null;
  regionId: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  initialPrice: number;
  previousPrice: number | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  hoaMonthly: number;
  redfinUrl: string;
  zillowUrl: string;
  propertyType: string;
  status: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastNotifiedAt: string | null;
  lastNotifiedPrice: number | null;
}

export type ListingAlertKind = "new" | "price_drop";

export interface ListingEvaluation {
  listing: PropertyListing;
  region: RegionConfig;
  estimateCurrent: MortgageBreakdown;
  estimate525: MortgageBreakdown;
  estimate675: MortgageBreakdown;
  matches: boolean;
  rejectionReasons: string[];
}

export interface BotStatusState {
  lastPollAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveBlocks: number;
  blockAlertSent: boolean;
  lastPollListingsCount: number;
  lastPollAlertsCount: number;
}
