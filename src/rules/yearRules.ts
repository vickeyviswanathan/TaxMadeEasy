import type { AgeBracket, TaxEra, TaxpayerInput } from './types';

/**
 * Per-Assessment-Year statutory computation tables.
 * Every number the tax engine needs for one AY lives here so a future AY
 * only adds a new entry instead of touching engine code.
 */
export interface YearRules {
  id: string;
  /** [upperLimit, rate] pairs; final tier uses Infinity. */
  newRegimeSlabs: ReadonlyArray<[number, number]>;
  oldRegimeSlabs: Record<AgeBracket, ReadonlyArray<[number, number]>>;
  standardDeduction: { newRegime: number; oldRegime: number };
  rebate87A: {
    newRegimeIncomeLimit: number;
    newRegimeMaxRebate: number;
    oldRegimeIncomeLimit: number;
    oldRegimeMaxRebate: number;
    /** Above this normal-taxable-income, new-regime rebate degrades to marginal relief. */
    marginalReliefThreshold: number;
  };
  surcharge: {
    /** [threshold, rate] tiers applied in both regimes. */
    tiers: ReadonlyArray<[number, number]>;
    /** Extra tiers that only exist in the old regime (e.g. 37% above ₹5 Cr). */
    oldRegimeExtraTiers: ReadonlyArray<[number, number]>;
    /** Surcharge cap on equity CG (111A + 112A) portions. */
    equityCgCap: number;
  };
  chapterVIACaps: {
    sec80C: number;
    sec80DSelfUnder60: number;
    sec80DSelfSenior: number;
    sec80DParentsNormal: number;
    sec80DParentsSenior: number;
    sec80CCD1B: number;
  };
  specialRates: {
    stcg111A: number;
    ltcg112A: number;
    ltcg112AExemption: number;
    otherCapitalGains: number;
    vda115BBH: number;
  };
  /** Max house-property loss set-off allowed in the old regime. */
  housePropertyLossSetoffLimit: number;
  cessRate: number;
  /**
   * Non-individual taxation (ITR-5/6/7 filers). Old/new regime comparison is
   * meaningless for these entities; the engine produces a single computation.
   * Company rates/surcharge verified against CBDT ITR-6 Validation Rules AY 2026-27,
   * Annexure 2 ("Applicable Tax rates"); AOP/trust MMR logic per ITR-5 Validation
   * Rules Annexure C. Firm 30% + 12% surcharge and MAT 15% are statutory rates not
   * printed verbatim in the vendored PDFs — flagged for human re-verification.
   */
  entityTax: {
    /** Partnership firm / LLP flat rate on total income. */
    firmRate: number;
    firmSurchargeRate: number;
    firmSurchargeThreshold: number;
    /** Domestic company default rate. */
    companyDomesticRate: number;
    /** Reduced rate when gross receipts <= companySmallTurnoverLimit (ITR-6 PDF Annexure 2). */
    companySmallRate: number;
    companySmallTurnoverLimit: number;
    /** Domestic company surcharge: mid tier (>1 Cr), high tier (>10 Cr). */
    companySurchargeMidRate: number;
    companySurchargeMidThreshold: number;
    companySurchargeHighRate: number;
    companySurchargeHighThreshold: number;
    /** MAT u/s 115JB on book profit. */
    mat115JBRate: number;
    /** AOP/BOI/trust Maximum Marginal Rate (simplification — see HANDOFF Phase 1c). */
    aopMmrRate: number;
    aopSurchargeRate: number;
    aopSurchargeThreshold: number;
  };
}

const AY_2026_27: YearRules = {
  id: 'AY_2026_27',
  newRegimeSlabs: [
    [400_000, 0],
    [800_000, 0.05],
    [1_200_000, 0.1],
    [1_600_000, 0.15],
    [2_000_000, 0.2],
    [2_400_000, 0.25],
    [Infinity, 0.3],
  ],
  oldRegimeSlabs: {
    under_60: [
      [250_000, 0],
      [500_000, 0.05],
      [1_000_000, 0.2],
      [Infinity, 0.3],
    ],
    '60_to_79': [
      [300_000, 0],
      [500_000, 0.05],
      [1_000_000, 0.2],
      [Infinity, 0.3],
    ],
    '80_plus': [
      [500_000, 0],
      [500_000, 0.05],
      [1_000_000, 0.2],
      [Infinity, 0.3],
    ],
  },
  standardDeduction: { newRegime: 75_000, oldRegime: 50_000 },
  rebate87A: {
    newRegimeIncomeLimit: 1_200_000,
    newRegimeMaxRebate: 60_000,
    oldRegimeIncomeLimit: 500_000,
    oldRegimeMaxRebate: 12_500,
    marginalReliefThreshold: 1_200_000,
  },
  surcharge: {
    tiers: [
      [5_000_000, 0.1],
      [10_000_000, 0.15],
      [20_000_000, 0.25],
    ],
    oldRegimeExtraTiers: [[50_000_000, 0.37]],
    equityCgCap: 0.15,
  },
  chapterVIACaps: {
    sec80C: 150_000,
    sec80DSelfUnder60: 25_000,
    sec80DSelfSenior: 50_000,
    sec80DParentsNormal: 25_000,
    sec80DParentsSenior: 50_000,
    sec80CCD1B: 50_000,
  },
  specialRates: {
    stcg111A: 0.2,
    ltcg112A: 0.125,
    ltcg112AExemption: 125_000,
    otherCapitalGains: 0.125,
    vda115BBH: 0.3,
  },
  housePropertyLossSetoffLimit: 200_000,
  cessRate: 0.04,
  entityTax: {
    firmRate: 0.3,
    firmSurchargeRate: 0.12,
    firmSurchargeThreshold: 10_000_000,
    companyDomesticRate: 0.3,
    companySmallRate: 0.25,
    companySmallTurnoverLimit: 4_000_000_000, // ₹400 crore gross receipts (ITR-6 PDF Annexure 2)
    companySurchargeMidRate: 0.07,
    companySurchargeMidThreshold: 10_000_000,
    companySurchargeHighRate: 0.12,
    companySurchargeHighThreshold: 100_000_000,
    mat115JBRate: 0.15,
    aopMmrRate: 0.3,
    aopSurchargeRate: 0.12,
    aopSurchargeThreshold: 10_000_000,
  },
};

export const RULES_BY_AY: Record<TaxEra, YearRules> = {
  AY_2026_27_ACT_1961: AY_2026_27,
  // Same slab/cap tables for Tax Year 2026-27 under the Income-tax Act, 2025;
  // only section numbering differs (handled by src/rules/registry.ts).
  TY_2026_27_ACT_2025: AY_2026_27,
};

export function rulesForInput(input: TaxpayerInput): YearRules {
  return RULES_BY_AY[input.era] ?? AY_2026_27;
}
