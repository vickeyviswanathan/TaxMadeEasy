import type { AgeBracket, TaxRegime, TaxpayerInput } from '../rules/types';
import { RULES_BY_AY, rulesForInput, type YearRules } from '../rules/yearRules';

export const NEW_SLABS: ReadonlyArray<[number, number]> = RULES_BY_AY.AY_2026_27_ACT_1961.newRegimeSlabs;

export function oldSlabs(age: AgeBracket): ReadonlyArray<[number, number]> {
  return RULES_BY_AY.AY_2026_27_ACT_1961.oldRegimeSlabs[age];
}

export function computeSlabTax(income: number, slabs: ReadonlyArray<[number, number]>): number {
  let tax = 0;
  let lower = 0;
  for (const [upper, rate] of slabs) {
    tax += Math.max(0, Math.min(income, upper) - lower) * rate;
    if (income <= upper) break;
    lower = upper;
  }
  return tax;
}

export const roundTen = (amount: number): number => Math.round(amount / 10) * 10;
const pos = (v: number | undefined): number => Math.max(0, Number(v) || 0);

export interface RegimeBreakdown {
  regime: TaxRegime;
  grossTotalIncome: number;
  standardDeduction: number;
  chapterVIADeductions: number;
  hraExemption: number;
  normalTaxableIncome: number;
  specialRateIncome: number;
  totalTaxableIncome: number;
  normalSlabTax: number;
  specialRateTax: number;
  rebate: number;
  taxAfterRebate: number;
  surcharge: number;
  cess: number;
  totalTaxPayable: number;
  taxesAlreadyPaid: number;
  netPayableOrRefund: number; // positive = payable, negative = refund
  ruleTrace: string[];
}

export interface TaxComparisonResult {
  old: RegimeBreakdown;
  new: RegimeBreakdown;
  recommended: TaxRegime;
  savings: number;
  taxAuditRequired: boolean;
  effectiveAuditThreshold: number;
  totalBusinessAndFoTurnover: number;
}

export function computeRegime(input: TaxpayerInput, regime: TaxRegime, rules: YearRules = rulesForInput(input)): RegimeBreakdown {
  const isNew = regime === 'new';
  const trace: string[] = [];

  const grossSalary = pos(input.grossSalary);
  const standardDeduction = Math.min(grossSalary, isNew ? rules.standardDeduction.newRegime : rules.standardDeduction.oldRegime);
  const hraExemption = isNew ? 0 : Math.min(pos(input.hraExemption), grossSalary);
  const netSalary = Math.max(0, grossSalary - standardDeduction - hraExemption);

  // House property: Old allows up to ₹2L self-occupied 24(b) loss set-off; New disallows HP loss set-off.
  // If the user filled homeLoanInterest directly (and left netHousePropertyIncome at 0), apply it cleanly without double-counting.
  const explicitHp = Number(input.netHousePropertyIncome) || 0;
  const effectiveHp = explicitHp !== 0 ? explicitHp : -pos(input.homeLoanInterest);
  const hpIncome = isNew
    ? Math.max(0, explicitHp)
    : Math.max(-rules.housePropertyLossSetoffLimit, effectiveHp);
  if (!isNew && explicitHp === 0 && pos(input.homeLoanInterest) > 0) {
    trace.push(`Old Regime Sec 24(b) home-loan interest deduction: ₹${Math.abs(hpIncome).toLocaleString('en-IN')} (cap ₹2L)`);
  }

  const businessAndTrading =
    (Number(input.businessNetProfit) || 0) +
    (Number(input.foNetProfit) || 0) +
    Math.max(0, Number(input.intradayProfit) || 0);

  const otherSources = pos(input.otherSourcesInterest) + pos(input.dividends) + pos(input.foreignIncome);

  // Special-rate incomes (kept separate from normal slabs)
  const stcg111A = pos(input.stcg111A);
  const ltcg112A = pos(input.ltcg112A);
  const otherCG = pos(input.otherCapitalGains);
  const vdaNetGain = pos(input.vdaNetGain);

  const normalGross = Math.max(0, netSalary + hpIncome + Math.max(0, businessAndTrading) + otherSources);
  const specialRateIncome = stcg111A + ltcg112A + otherCG + vdaNetGain;
  const grossTotalIncome = grossSalary + Math.max(0, hpIncome) + Math.max(0, businessAndTrading) + otherSources + specialRateIncome;

  // Chapter VI-A deductions
  const empNps = pos(input.sec80CCD2_employerNps);
  let chapterVIA = empNps;
  if (!isNew) {
    const caps = rules.chapterVIACaps;
    const cap80C = Math.min(pos(input.sec80C_123), caps.sec80C);
    const self80DCap = input.age === 'under_60' ? caps.sec80DSelfUnder60 : caps.sec80DSelfSenior;
    const parents80DCap = input.parentsSeniorCitizen ? caps.sec80DParentsSenior : caps.sec80DParentsNormal;
    const cap80D = Math.min(pos(input.sec80D_126_self), self80DCap) + Math.min(pos(input.sec80D_126_parents), parents80DCap);
    const capNpsSelf = Math.min(pos(input.sec80CCD1B_npsSelf), caps.sec80CCD1B);
    chapterVIA += cap80C + cap80D + capNpsSelf + pos(input.sec80G_donations) + pos(input.otherOldDeductions);
    trace.push(`Old Chapter VI-A: 80C/123=₹${cap80C.toLocaleString('en-IN')}, 80D/126=₹${cap80D.toLocaleString('en-IN')}, 80CCD(1B)=₹${capNpsSelf.toLocaleString('en-IN')}, 80CCD(2)=₹${empNps.toLocaleString('en-IN')}`);
  } else if (empNps > 0) {
    trace.push(`New Regime employer NPS (80CCD(2)/124)=₹${empNps.toLocaleString('en-IN')}`);
  }

  const normalTaxableIncome = roundTen(Math.max(0, normalGross - chapterVIA));
  const totalTaxableIncome = roundTen(normalTaxableIncome + specialRateIncome);

  // Slab tax on normal income
  const slabs = isNew ? rules.newRegimeSlabs : rules.oldRegimeSlabs[input.age];
  const normalSlabTax = computeSlabTax(normalTaxableIncome, slabs);

  // Special-rate tax
  const tax111A = stcg111A * rules.specialRates.stcg111A;
  const taxable112A = Math.max(0, ltcg112A - rules.specialRates.ltcg112AExemption);
  const tax112A = taxable112A * rules.specialRates.ltcg112A;
  const taxOtherCG = otherCG * rules.specialRates.otherCapitalGains;
  const taxVDA = vdaNetGain * rules.specialRates.vda115BBH;
  const specialRateTax = tax111A + tax112A + taxOtherCG + taxVDA;

  if (vdaNetGain > 0) trace.push(`VDA 115BBH: ₹${vdaNetGain.toLocaleString('en-IN')} × 30% = ₹${Math.round(taxVDA).toLocaleString('en-IN')}`);
  if (ltcg112A > 0) trace.push(`LTCG 112A/198: ₹${taxable112A.toLocaleString('en-IN')} above ₹1.25L × 12.5% = ₹${Math.round(tax112A).toLocaleString('en-IN')}`);
  if (stcg111A > 0) trace.push(`STCG 111A/196: ₹${stcg111A.toLocaleString('en-IN')} × 20% = ₹${Math.round(tax111A).toLocaleString('en-IN')}`);

  // Rebate u/s 87A / 156 (ONLY resident individuals, ONLY against normal slab tax)
  let rebate = 0;
  const isResidentIndividual = input.taxpayerType === 'individual' && input.residency !== 'NRI';
  if (isResidentIndividual) {
    if (isNew) {
      if (normalTaxableIncome <= rules.rebate87A.newRegimeIncomeLimit) {
        rebate = Math.min(normalSlabTax, rules.rebate87A.newRegimeMaxRebate);
      } else {
        // Marginal relief above ₹12L
        rebate = Math.max(0, normalSlabTax - (normalTaxableIncome - rules.rebate87A.marginalReliefThreshold));
        if (rebate > 0) trace.push(`New Regime marginal relief applied above ₹12L: ₹${Math.round(rebate).toLocaleString('en-IN')}`);
      }
    } else if (normalTaxableIncome <= rules.rebate87A.oldRegimeIncomeLimit) {
      rebate = Math.min(normalSlabTax, rules.rebate87A.oldRegimeMaxRebate);
    }
  }

  const taxAfterRebate = Math.max(0, normalSlabTax - rebate) + specialRateTax;

  // Surcharge + Marginal Relief (special-rate equity CG surcharge capped at 15%)
  const tiers: Array<[number, number]> = [
    ...rules.surcharge.tiers,
    ...(isNew ? [] : rules.surcharge.oldRegimeExtraTiers),
  ];

  let surcharge = 0;
  let prevRate = 0;
  for (const [threshold, rate] of tiers) {
    if (totalTaxableIncome <= threshold) break;
    const cgTaxPortion = tax111A + tax112A;
    const otherTaxPortion = Math.max(0, taxAfterRebate - cgTaxPortion);
    const rawSurcharge = otherTaxPortion * rate + cgTaxPortion * Math.min(rate, rules.surcharge.equityCgCap);
    const taxAtThreshold = computeSlabTax(threshold, slabs) * (1 + prevRate);
    const maxAllowedTotal = taxAtThreshold + (totalTaxableIncome - threshold);
    surcharge = Math.max(0, Math.min(rawSurcharge, maxAllowedTotal - taxAfterRebate));
    prevRate = rate;
  }

  const cess = (taxAfterRebate + surcharge) * rules.cessRate;
  const totalTaxPayable = roundTen(taxAfterRebate + surcharge + cess);
  const taxesAlreadyPaid =
    pos(input.tdsTotal) +
    pos(input.vdaTds194S) +
    pos(input.advanceTaxPaid) +
    pos(input.selfAssessmentTaxPaid) +
    pos(input.foreignTaxPaid);
  const netPayableOrRefund = totalTaxPayable - taxesAlreadyPaid;

  return {
    regime,
    grossTotalIncome,
    standardDeduction,
    chapterVIADeductions: chapterVIA,
    hraExemption,
    normalTaxableIncome,
    specialRateIncome,
    totalTaxableIncome,
    normalSlabTax: Math.round(normalSlabTax),
    specialRateTax: Math.round(specialRateTax),
    rebate: Math.round(rebate),
    taxAfterRebate: Math.round(taxAfterRebate),
    surcharge: Math.round(surcharge),
    cess: Math.round(cess),
    totalTaxPayable,
    taxesAlreadyPaid,
    netPayableOrRefund,
    ruleTrace: trace,
  };
}

/**
 * Single entity computation for firm_llp / company / trust_aop (ITR-5/6/7).
 * Flat entity rates from rules.entityTax; special-rate CG/VDA math is shared with
 * individuals; Chapter VI-A limited to 80G + 80CCD(2) + other (80C/80D are
 * individual/HUF-only). No 87A rebate, no marginal relief on surcharge (documented
 * simplification). Companies additionally apply MAT u/s 115JB higher-of logic.
 */
export function computeEntityTax(input: TaxpayerInput, rules: YearRules = rulesForInput(input)): RegimeBreakdown {
  const trace: string[] = [];
  const et = rules.entityTax;

  const grossSalary = pos(input.grossSalary); // unusual for entities; passed through
  const hpIncome = Math.max(-rules.housePropertyLossSetoffLimit, Number(input.netHousePropertyIncome) || 0);
  const businessAndTrading =
    (Number(input.businessNetProfit) || 0) + (Number(input.foNetProfit) || 0) + Math.max(0, Number(input.intradayProfit) || 0);
  const otherSources = pos(input.otherSourcesInterest) + pos(input.dividends) + pos(input.foreignIncome);

  const stcg111A = pos(input.stcg111A);
  const ltcg112A = pos(input.ltcg112A);
  const otherCG = pos(input.otherCapitalGains);
  const vdaNetGain = pos(input.vdaNetGain);

  const normalGross = Math.max(0, grossSalary + hpIncome + Math.max(0, businessAndTrading) + otherSources);
  const specialRateIncome = stcg111A + ltcg112A + otherCG + vdaNetGain;
  const grossTotalIncome = grossSalary + Math.max(0, hpIncome) + Math.max(0, businessAndTrading) + otherSources + specialRateIncome;

  // Entities: 80C/80D/80CCD(1B) are individual/HUF-only; 80G & 80CCD(2) apply to all assessees.
  const chapterVIA = pos(input.sec80G_donations) + pos(input.sec80CCD2_employerNps) + pos(input.otherOldDeductions);
  const normalTaxableIncome = roundTen(Math.max(0, normalGross - chapterVIA));
  const totalTaxableIncome = roundTen(normalTaxableIncome + specialRateIncome);

  const tax111A = stcg111A * rules.specialRates.stcg111A;
  const taxable112A = Math.max(0, ltcg112A - rules.specialRates.ltcg112AExemption);
  const tax112A = taxable112A * rules.specialRates.ltcg112A;
  const taxOtherCG = otherCG * rules.specialRates.otherCapitalGains;
  const taxVDA = vdaNetGain * rules.specialRates.vda115BBH;
  const specialRateTax = tax111A + tax112A + taxOtherCG + taxVDA;

  let normalSlabTax = 0;
  if (input.taxpayerType === 'firm_llp') {
    normalSlabTax = normalTaxableIncome * et.firmRate;
    trace.push(`Firm/LLP flat rate: ₹${normalTaxableIncome.toLocaleString('en-IN')} × ${et.firmRate * 100}% = ₹${Math.round(normalSlabTax).toLocaleString('en-IN')}`);
  } else if (input.taxpayerType === 'company') {
    const turnover = pos(input.businessTurnover) + pos(input.foTurnover);
    const rate = turnover <= et.companySmallTurnoverLimit ? et.companySmallRate : et.companyDomesticRate;
    normalSlabTax = normalTaxableIncome * rate;
    trace.push(
      `Domestic company rate ${rate * 100}% (turnover ₹${turnover.toLocaleString('en-IN')} ${turnover <= et.companySmallTurnoverLimit ? '≤' : '>'} ₹400 Cr): ₹${Math.round(normalSlabTax).toLocaleString('en-IN')}`
    );
  } else {
    normalSlabTax = normalTaxableIncome * et.aopMmrRate;
    trace.push(`AOP/Trust at Maximum Marginal Rate ${et.aopMmrRate * 100}% (simplified — slab-vs-MMR member analysis not modeled)`);
  }

  const taxAfterRebate = normalSlabTax + specialRateTax; // no 87A rebate for entities

  // Surcharge (entity tiers; equity-CG portion capped at 15%; no marginal relief — documented simplification)
  let surchargeRate = 0;
  if (input.taxpayerType === 'company') {
    if (totalTaxableIncome > et.companySurchargeHighThreshold) surchargeRate = et.companySurchargeHighRate;
    else if (totalTaxableIncome > et.companySurchargeMidThreshold) surchargeRate = et.companySurchargeMidRate;
  } else if (input.taxpayerType === 'firm_llp') {
    if (totalTaxableIncome > et.firmSurchargeThreshold) surchargeRate = et.firmSurchargeRate;
  } else if (totalTaxableIncome > et.aopSurchargeThreshold) {
    surchargeRate = et.aopSurchargeRate;
  }
  const cgTaxPortion = tax111A + tax112A;
  const otherTaxPortion = Math.max(0, taxAfterRebate - cgTaxPortion);
  const surcharge = otherTaxPortion * surchargeRate + cgTaxPortion * Math.min(surchargeRate, rules.surcharge.equityCgCap);

  const cess = (taxAfterRebate + surcharge) * rules.cessRate;
  let totalTaxPayable = roundTen(taxAfterRebate + surcharge + cess);

  // MAT u/s 115JB for companies: pay the higher of normal tax vs 15% of book profit (+ cess).
  if (input.taxpayerType === 'company') {
    const matBookProfit = pos(input.entityProfile?.matBookProfit);
    if (matBookProfit > 0) {
      const matTotal = roundTen(matBookProfit * et.mat115JBRate * (1 + rules.cessRate));
      if (matTotal > totalTaxPayable) {
        trace.push(
          `MAT u/s 115JB applies: 15% of book profit ₹${matBookProfit.toLocaleString('en-IN')} + cess = ₹${matTotal.toLocaleString('en-IN')} > normal tax ₹${totalTaxPayable.toLocaleString('en-IN')}. MAT credit of ₹${(matTotal - totalTaxPayable).toLocaleString('en-IN')} arises (carryforward NOT modeled).`
        );
        totalTaxPayable = matTotal;
      } else {
        trace.push(`Normal tax ₹${totalTaxPayable.toLocaleString('en-IN')} ≥ MAT u/s 115JB ₹${matTotal.toLocaleString('en-IN')} — MAT not payable.`);
      }
    }
  }

  const taxesAlreadyPaid =
    pos(input.tdsTotal) + pos(input.vdaTds194S) + pos(input.advanceTaxPaid) + pos(input.selfAssessmentTaxPaid) + pos(input.foreignTaxPaid);
  const netPayableOrRefund = totalTaxPayable - taxesAlreadyPaid;

  return {
    regime: 'new', // single computation; regime label is meaningless for entities
    grossTotalIncome,
    standardDeduction: 0,
    chapterVIADeductions: chapterVIA,
    hraExemption: 0,
    normalTaxableIncome,
    specialRateIncome,
    totalTaxableIncome,
    normalSlabTax: Math.round(normalSlabTax),
    specialRateTax: Math.round(specialRateTax),
    rebate: 0,
    taxAfterRebate: Math.round(taxAfterRebate),
    surcharge: Math.round(surcharge),
    cess: Math.round(cess),
    totalTaxPayable,
    taxesAlreadyPaid,
    netPayableOrRefund,
    ruleTrace: trace,
  };
}

export function compareTaxRegimes(input: TaxpayerInput, rules: YearRules = rulesForInput(input)): TaxComparisonResult {
  const totalBusinessAndFoTurnoverEarly = pos(input.businessTurnover) + pos(input.foTurnover);
  if (input.taxpayerType === 'firm_llp' || input.taxpayerType === 'company' || input.taxpayerType === 'trust_aop') {
    // Entities have no old/new regime choice: one honest computation, mirrored to
    // both breakdowns, savings = 0, recommended = 'new' (no 10-IEA/10IF semantics).
    const entity = computeEntityTax(input, rules);
    const effectiveAuditThresholdEntity = (Number(input.cashReceiptsPercent) || 0) <= 5 ? 100_000_000 : 10_000_000;
    return {
      old: entity,
      new: entity,
      recommended: 'new',
      savings: 0,
      taxAuditRequired: input.businessMode === 'regular_books' && totalBusinessAndFoTurnoverEarly > effectiveAuditThresholdEntity,
      effectiveAuditThreshold: effectiveAuditThresholdEntity,
      totalBusinessAndFoTurnover: totalBusinessAndFoTurnoverEarly,
    };
  }
  const oldRes = computeRegime(input, 'old', rules);
  const newRes = computeRegime(input, 'new', rules);
  const recommended: TaxRegime = newRes.totalTaxPayable <= oldRes.totalTaxPayable ? 'new' : 'old';
  const savings = Math.abs(oldRes.totalTaxPayable - newRes.totalTaxPayable);

  const totalBusinessAndFoTurnover = pos(input.businessTurnover) + pos(input.foTurnover);
  const effectiveAuditThreshold = (Number(input.cashReceiptsPercent) || 0) <= 5 ? 100_000_000 : 10_000_000;
  const taxAuditRequired =
    input.businessMode === 'regular_books' && totalBusinessAndFoTurnover > effectiveAuditThreshold;

  return {
    old: oldRes,
    new: newRes,
    recommended,
    savings,
    taxAuditRequired,
    effectiveAuditThreshold,
    totalBusinessAndFoTurnover,
  };
}
