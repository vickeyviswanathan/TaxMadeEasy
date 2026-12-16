import { describe, expect, it } from 'vitest';
import { TAX_RULES_REGISTRY } from '../src/rules/registry';
import { DEFAULT_INPUT } from '../src/rules/defaultInput';
import {
  NEW_SLABS,
  computeRegime,
  computeSlabTax,
  compareTaxRegimes,
} from '../src/engine/tax';
import { routeITRForm } from '../src/engine/itrRouter';
import type { TaxpayerInput } from '../src/rules/types';

type CaseCtx = { input: Record<string, unknown>; expected: unknown };

// Clean base: DEFAULT_INPUT's profile fields, all sample income/deduction zeroed,
// so each rule test measures exactly the rule under test.
const ZED = {
  grossSalary: 0,
  housePropertyCount: 0,
  netHousePropertyIncome: 0,
  otherSourcesInterest: 0,
  dividends: 0,
  agriculturalIncome: 0,
  stcg111A: 0,
  ltcg112A: 0,
  otherCapitalGains: 0,
  hasUnlistedShares: false,
  isDirectorInCompany: false,
  businessMode: 'none' as const,
  businessTurnover: 0,
  businessNetProfit: 0,
  foTurnover: 0,
  foNetProfit: 0,
  intradayProfit: 0,
  cashReceiptsPercent: 0,
  vdaNetGain: 0,
  vdaLoss: 0,
  vdaTds194S: 0,
  usesForeignCryptoExchange: false,
  hasForeignAssetsOrIncome: false,
  foreignIncome: 0,
  foreignTaxPaid: 0,
  hraExemption: 0,
  sec80C_123: 0,
  sec80D_126_self: 0,
  sec80D_126_parents: 0,
  parentsSeniorCitizen: false,
  sec80CCD1B_npsSelf: 0,
  sec80CCD2_employerNps: 0,
  sec80G_donations: 0,
  otherOldDeductions: 0,
};
const Z = { ...DEFAULT_INPUT, ...ZED };

function byName(ruleId: string): (c: CaseCtx) => unknown {
  switch (ruleId) {
    case 'IN-2026-NEW-SLABS':
      return (c) => computeSlabTax(Number(c.input.taxable), NEW_SLABS);
    case 'IN-2026-REBATE-87A-156':
      return (c) =>
        computeRegime(
          { ...Z, grossSalary: Number(c.input.taxable) + 75000, residency: c.input.residency as TaxpayerInput['residency'] } as TaxpayerInput,
          'new',
        ).totalTaxPayable;
    case 'IN-2026-STD-DEDUCTION':
      return (c) =>
        computeRegime(
          { ...Z, grossSalary: Number(c.input.grossSalary) } as TaxpayerInput,
          c.input.regime as 'new' | 'old',
        ).standardDeduction;
    case 'IN-2026-SEC80C-123':
      return (c) =>
        computeRegime(
          { ...Z, grossSalary: 1_000_000, sec80C_123: Number(c.input.claimed) } as TaxpayerInput,
          c.input.regime as 'new' | 'old',
        ).chapterVIADeductions;
    case 'IN-2026-SEC80D-126':
      return (c) =>
        computeRegime(
          {
            ...Z,
            grossSalary: 1_000_000,
            sec80D_126_self: Number(c.input.self),
            sec80D_126_parents: Number(c.input.parents),
            parentsSeniorCitizen: Boolean(c.input.parentsSenior),
          } as TaxpayerInput,
          'old',
        ).chapterVIADeductions;
    case 'IN-2026-HRA-10-13A-RULE279':
      return (c) =>
        computeRegime(
          { ...Z, grossSalary: 1_000_000, hraExemption: Number(c.input.hraExemption) } as TaxpayerInput,
          c.input.regime as 'new' | 'old',
        ).hraExemption;
    case 'IN-2026-LTCG-112A-198':
      return (c) =>
        computeRegime({ ...Z, ltcg112A: Number(c.input.ltcg112A) } as TaxpayerInput, 'new')
          .specialRateTax;
    case 'IN-2026-VDA-CRYPTO-115BBH':
      return (c) =>
        computeRegime({ ...Z, vdaNetGain: Number(c.input.vdaNetGain) } as TaxpayerInput, 'new')
          .totalTaxPayable;
    case 'IN-2026-SCHEDULE-FA-BMA':
      return (c) =>
        routeITRForm(
          { ...Z, residency: c.input.residency as TaxpayerInput['residency'], usesForeignCryptoExchange: Boolean(c.input.usesForeignCryptoExchange) } as TaxpayerInput,
          1_000_000,
        ).form;
    case 'IN-2026-AUDIT-44AB-63':
      return (c) =>
        compareTaxRegimes({
          ...Z,
          businessMode: 'regular_books',
          foTurnover: Number(c.input.foTurnover),
          foNetProfit: 1_000_000,
          cashReceiptsPercent: Number(c.input.cashReceiptsPercent),
        } as TaxpayerInput).taxAuditRequired;
    default:
      throw new Error(`No executor wired for rule ${ruleId} — add a case in tests/registry.test.ts`);
  }
}
describe('TAX_RULES_REGISTRY embedded automated_test_cases', () => {
  it('covers all 9 registry rules', () => {
    expect(TAX_RULES_REGISTRY.length).toBeGreaterThanOrEqual(10);
    for (const rule of TAX_RULES_REGISTRY) {
      expect(() => byName(rule.rule_id)).not.toThrow();
    }
  });

  it('every rule carries dual-Act section refs and valid effective dates', () => {
    for (const rule of TAX_RULES_REGISTRY) {
      expect(rule.act_and_section.current_2025).toMatch(/Act, 2025/);
      expect(rule.act_and_section.legacy_1961).toMatch(/Act, 1961/);
      expect(new Date(rule.effective_dates.from).getTime()).toBeGreaterThan(0);
      if (rule.effective_dates.until) {
        expect(new Date(rule.effective_dates.until).getTime()).toBeGreaterThanOrEqual(
          new Date(rule.effective_dates.from).getTime(),
        );
      }
    }
  });

  for (const rule of TAX_RULES_REGISTRY) {
    describe(rule.rule_id, () => {
      const exec = byName(rule.rule_id);
      for (const tc of rule.automated_test_cases ?? []) {
        it(tc.name, () => {
          expect(exec(tc as CaseCtx)).toBe(tc.expected);
        });
      }
    });
  }
});
