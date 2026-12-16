export type TaxEra = 'AY_2026_27_ACT_1961' | 'TY_2026_27_ACT_2025';
export type TaxRegime = 'old' | 'new';
export type AgeBracket = 'under_60' | '60_to_79' | '80_plus';
export type TaxpayerType = 'individual' | 'huf' | 'firm_llp' | 'company' | 'trust_aop';
export type ResidencyStatus = 'ROR' | 'RNOR' | 'NRI';
export type ITRForm = 'ITR-1' | 'ITR-2' | 'ITR-3' | 'ITR-4' | 'ITR-5' | 'ITR-6' | 'ITR-7';
export type CBDTDefectCategory = 'A' | 'B' | 'D' | 'INFO';

export interface TaxRuleMetadata {
  rule_id: string;
  title: string;
  assessment_or_tax_year: string[];
  itr_forms_and_schedules: string[];
  act_and_section: {
    current_2025: string;
    legacy_1961: string;
  };
  eligibility_conditions: string[];
  calculation_formula: string;
  exceptions_and_exclusions: string[];
  source_citation: {
    document: string;
    page_or_paragraph: string;
  };
  effective_dates: {
    from: string;
    until: string | null;
  };
  cbdt_defect_category: CBDTDefectCategory;
  automated_test_cases: Array<{
    name: string;
    input: Record<string, unknown>;
    expected: unknown;
  }>;
}

export interface BankAccountDetail {
  ifsc: string;
  accountNumber: string;
  accountType: 'SB' | 'CA' | 'CC' | 'OD' | 'NRO' | 'CGAS' | 'OTH';
  refundPreferred: boolean;
}

export interface AddressProfile {
  doorNo?: string;
  street?: string;
  locality?: string;
  city?: string;
  /** ITD 2-digit StateCode ('01'..'37', '99'). */
  state?: string;
  pincode?: string;
  country?: string;
  /** ISO date YYYY-MM-DD. */
  dob?: string;
  mobile?: string;
  email?: string;
  fatherName?: string;
  bankAccounts: BankAccountDetail[];
}

export interface BusinessPartner {
  name: string;
  pan: string;
  sharePercent: number;
  remuneration: number;
  interestOnCapital: number;
}

export interface BusinessBooks {
  turnover: number;
  grossReceipts: number;
  purchases: number;
  expenses: Array<{ label: string; amount: number }>;
  netProfitPerBooks: number;
  balanceSheet: {
    capital: number;
    loans: number;
    fixedAssets: number;
    investments: number;
    debtors: number;
    creditors: number;
    cashBank: number;
  };
  partners: BusinessPartner[];
}

export interface ForeignDetail {
  fsiRows: Array<{ country: string; income: number; taxPaid: number }>;
  faEntries: Array<{ country: string; entityName: string; accountOrAssetType: string; peakBalance: number }>;
}

export interface EntityProfile {
  cin?: string;
  /** ISO date YYYY-MM-DD. */
  dateOfIncorporation?: string;
  matBookProfit?: number;
  trustType?: string;
  registrationNumber?: string;
}

export interface TaxpayerInput {
  era: TaxEra;
  taxpayerType: TaxpayerType;
  residency: ResidencyStatus;
  age: AgeBracket;
  pan?: string;
  fullName?: string;

  // Income heads (INR)
  grossSalary: number;
  housePropertyCount: number;
  netHousePropertyIncome: number; // can be negative (loss up to 2L in old regime)
  otherSourcesInterest: number;
  dividends: number;
  agriculturalIncome: number;

  // Capital gains & trading
  stcg111A: number; // Listed equity / equity MF STCG (20% from 23 Jul 2024)
  ltcg112A: number; // Listed equity / equity MF LTCG (12.5% above 1.25L exemption)
  otherCapitalGains: number; // Property, debt MF, unlisted shares, etc.
  hasUnlistedShares: boolean;
  isDirectorInCompany: boolean;

  // Business / Profession / F&O
  businessMode: 'none' | 'presumptive_44ad' | 'presumptive_44ada' | 'regular_books';
  businessTurnover: number;
  businessNetProfit: number;
  foTurnover: number;
  foNetProfit: number;
  intradayProfit: number;
  cashReceiptsPercent: number; // <= 5% raises 44AB/Sec 63 audit limit to 10 Cr

  // Crypto / Virtual Digital Assets (VDA)
  vdaNetGain: number;
  vdaLoss: number; // Tracked to warn user it CANNOT be set off
  vdaTds194S: number;
  usesForeignCryptoExchange: boolean; // Triggers BOTH Schedule VDA and Schedule FA

  // Foreign Assets & Income
  hasForeignAssetsOrIncome: boolean;
  foreignIncome: number;
  foreignTaxPaid: number;

  // Deductions & Exemptions (Old Regime unless noted)
  hraExemption: number;
  sec80C_123: number; // Capped at 1.5L (Old)
  sec80D_126_self: number; // Up to 25k / 50k senior (Old)
  sec80D_126_parents: number; // Up to 25k / 50k senior (Old)
  parentsSeniorCitizen: boolean;
  sec80CCD1B_npsSelf: number; // Up to 50k (Old)
  sec80CCD2_employerNps: number; // Allowed in BOTH (14% new / 10% old)
  sec80G_donations: number;
  otherOldDeductions: number;

  // Taxes paid & AIS/26AS reconciliation figures
  tdsTotal: number;
  advanceTaxPaid: number;
  selfAssessmentTaxPaid: number;
  /** Optional per-quarter advance-tax payments [Q1..Q4] (in-quarter amounts, not cumulative). */
  advanceTaxQuarterlyPaid?: number[];

  // Housing & rent (Planner tab: HRA vs home-loan optimizer)
  annualRentPaid?: number;
  /** Metro city for the 50% HRA salary cap (Delhi/Mumbai/Kolkata/Chennai; else 40%). */
  hraMetroCity?: boolean;
  /** Self-occupied home-loan interest (Sec 24(b), capped at ₹2L). */
  homeLoanInterest?: number;
  /** Home-loan principal repaid (counts within the 80C ₹1.5L cap). */
  homeLoanPrincipal?: number;
  aisSalary?: number;
  aisInterest?: number;
  aisDividends?: number;
  aisCapitalGains?: number;
  form26asTds?: number;

  // Filing history & supporting forms
  filedForm10IEA?: boolean;
  filedForm67?: boolean;
  filedForm10E?: boolean;
  hasLateOrDefectiveHistory?: boolean;
  highValueTxnFlag?: boolean;

  // Optional nested sub-models (Phase 0: populated by the extended form / future parsers)
  addressProfile?: AddressProfile;
  businessBooks?: BusinessBooks;
  foreignDetail?: ForeignDetail;
  entityProfile?: EntityProfile;
}
