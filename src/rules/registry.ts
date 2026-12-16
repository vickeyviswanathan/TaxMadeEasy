import type { TaxRuleMetadata } from './types';

export const TAX_RULES_REGISTRY: TaxRuleMetadata[] = [
  {
    rule_id: 'IN-2026-NEW-SLABS',
    title: 'Default New Tax Regime Slabs (Individual/HUF)',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ITR-4', 'PartB_TTI'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 202',
      legacy_1961: 'Income-tax Act, 1961 — Section 115BAC(1A)',
    },
    eligibility_conditions: ['Individual, HUF, AOP, BOI, or AJP', 'Default regime unless opted out'],
    calculation_formula: '0-4L:0%, 4-8L:5%, 8-12L:10%, 12-16L:15%, 16-20L:20%, 20-24L:25%, >24L:30%',
    exceptions_and_exclusions: ['Special-rate incomes (111A/112/112A/115BBH) taxed at respective special rates'],
    source_citation: {
      document: 'Finance Act 2025 & Finance Bill 2026 Explanatory Memorandum',
      page_or_paragraph: 'First Schedule Part III / Section 202 Table',
    },
    effective_dates: { from: '2025-04-01', until: null },
    cbdt_defect_category: 'A',
    automated_test_cases: [
      { name: '12L normal income base tax is 60,000 before rebate', input: { taxable: 1200000 }, expected: 60000 },
      { name: '24L normal income base tax is 300,000', input: { taxable: 2400000 }, expected: 300000 },
    ],
  },
  {
    rule_id: 'IN-2026-REBATE-87A-156',
    title: 'Resident Individual Rebate + Marginal Relief (New Regime)',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ITR-4', 'PartB_TTI'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 156',
      legacy_1961: 'Income-tax Act, 1961 — Section 87A',
    },
    eligibility_conditions: ['Resident individual (ROR or RNOR)', 'Normal slab income <= ₹12,00,000 (or marginal relief band)'],
    calculation_formula: 'if normalTaxable <= 12L: min(normalBaseTax, 60000); else: max(0, normalBaseTax - (normalTaxable - 12L))',
    exceptions_and_exclusions: [
      'Not available to NRIs, HUFs, firms, or companies',
      'Not available against special-rate capital gains (111A/112/112A) or VDA (115BBH)',
    ],
    source_citation: {
      document: 'Finance Act 2025 / CBDT ITR-1 & ITR-2 Validation Rules AY 2026-27',
      page_or_paragraph: 'Section 87A / Section 156',
    },
    effective_dates: { from: '2025-04-01', until: null },
    cbdt_defect_category: 'A',
    automated_test_cases: [
      { name: '12L resident pays 0 tax', input: { taxable: 1200000, residency: 'ROR' }, expected: 0 },
      { name: '12.2L resident gets marginal relief capped at 20k + 4% cess', input: { taxable: 1220000, residency: 'ROR' }, expected: 20800 },
    ],
  },
  {
    rule_id: 'IN-2026-STD-DEDUCTION',
    title: 'Standard Deduction on Salary',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ITR-4', 'ScheduleS'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 19(1)',
      legacy_1961: 'Income-tax Act, 1961 — Section 16(ia)',
    },
    eligibility_conditions: ['Income chargeable under Salaries'],
    calculation_formula: 'New Regime: min(grossSalary, 75000); Old Regime: min(grossSalary, 50000)',
    exceptions_and_exclusions: ['Cannot exceed gross salary'],
    source_citation: {
      document: 'CBDT ITR-1 Validation Rules AY 2026-27',
      page_or_paragraph: 'Category A — Schedule S',
    },
    effective_dates: { from: '2025-04-01', until: null },
    cbdt_defect_category: 'A',
    automated_test_cases: [
      { name: 'New regime standard deduction capped at 75,000', input: { grossSalary: 1500000, regime: 'new' }, expected: 75000 },
      { name: 'Old regime standard deduction capped at 50,000', input: { grossSalary: 1500000, regime: 'old' }, expected: 50000 },
    ],
  },
  {
    rule_id: 'IN-2026-SEC80C-123',
    title: 'Savings & Investments Deduction (PPF, ELSS, EPF, LIC, Tuition)',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ITR-4', 'Schedule80C', 'ScheduleVIA'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 123 (Schedule XV)',
      legacy_1961: 'Income-tax Act, 1961 — Section 80C',
    },
    eligibility_conditions: ['Individual or HUF', 'Old Tax Regime opted'],
    calculation_formula: 'min(claimed_80C_123, 150000)',
    exceptions_and_exclusions: ['Disallowed under New Tax Regime (Section 115BAC / Section 202)'],
    source_citation: {
      document: 'Income-tax Act, 2025 & CBDT ITR-1 Validation Rules AY 2026-27',
      page_or_paragraph: 'Section 123 / Category A Cap',
    },
    effective_dates: { from: '2026-04-01', until: null },
    cbdt_defect_category: 'D',
    automated_test_cases: [
      { name: 'Capped at 1.5L in old regime', input: { regime: 'old', claimed: 220000 }, expected: 150000 },
      { name: 'Disallowed in new regime', input: { regime: 'new', claimed: 150000 }, expected: 0 },
    ],
  },
  {
    rule_id: 'IN-2026-SEC80D-126',
    title: 'Health Insurance Premium & Preventive Checkup',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ITR-4', 'Schedule80D'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 126',
      legacy_1961: 'Income-tax Act, 1961 — Section 80D',
    },
    eligibility_conditions: ['Individual or HUF', 'Old Tax Regime opted'],
    calculation_formula: 'min(self, age>=60 ? 50000 : 25000) + min(parents, parentsSenior ? 50000 : 25000)',
    exceptions_and_exclusions: ['Not available under New Tax Regime'],
    source_citation: {
      document: 'Income-tax Act, 2025 & CBDT ITR-1 Validation Rules AY 2026-27',
      page_or_paragraph: 'Section 126 / Schedule 80D',
    },
    effective_dates: { from: '2026-04-01', until: null },
    cbdt_defect_category: 'D',
    automated_test_cases: [
      { name: 'Under-60 self + senior parents capped at 75,000', input: { self: 30000, parents: 60000, parentsSenior: true }, expected: 75000 },
    ],
  },
  {
    rule_id: 'IN-2026-HRA-10-13A-RULE279',
    title: 'House Rent Allowance (HRA) Exemption',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1', 'ITR-2', 'ITR-3', 'ScheduleEA10_13A', 'ScheduleS'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 11(1) Sch. III (Rule 279, Form 124)',
      legacy_1961: 'Income-tax Act, 1961 — Section 10(13A) (Form 12BB)',
    },
    eligibility_conditions: ['Salaried employee receiving HRA and paying rent', 'Old Tax Regime opted'],
    calculation_formula: 'min(actualHRA, rentPaid - 10% of basic+DA, metro ? 50% : 40% of basic+DA)',
    exceptions_and_exclusions: ['Disallowed in New Tax Regime; landlord PAN mandatory if annual rent > ₹1,00,000'],
    source_citation: {
      document: 'Income-tax Rules, 2026 (G.S.R. 198(E))',
      page_or_paragraph: 'Rule 279 / Form 124',
    },
    effective_dates: { from: '2026-04-01', until: null },
    cbdt_defect_category: 'D',
    automated_test_cases: [
      { name: 'Disallowed in new regime', input: { regime: 'new', hraExemption: 180000 }, expected: 0 },
    ],
  },
  {
    rule_id: 'IN-2026-LTCG-112A-198',
    title: 'Listed Equity / Equity MF Long-Term Capital Gains',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-1 (<=1.25L)', 'ITR-2', 'ITR-3', 'ITR-4 (<=1.25L)', 'Schedule112A'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 198',
      legacy_1961: 'Income-tax Act, 1961 — Section 112A',
    },
    eligibility_conditions: ['Listed equity shares or equity-oriented MF held > 12 months with STT paid'],
    calculation_formula: 'max(0, ltcg112A - 125000) * 0.125',
    exceptions_and_exclusions: ['No 87A/156 rebate allowed on 112A tax; ITR-1/ITR-4 allowed only if LTCG <= ₹1.25L and no capital loss carry-forward'],
    source_citation: {
      document: 'Finance Act 2025 & AY 2026-27 ITR-1 Schema V1.1',
      page_or_paragraph: 'LTCG112A object',
    },
    effective_dates: { from: '2024-07-23', until: null },
    cbdt_defect_category: 'A',
    automated_test_cases: [
      { name: '1.25L LTCG is exempt', input: { ltcg112A: 125000 }, expected: 0 },
      { name: '2.25L LTCG taxed at 12.5% on 1L excess = 12,500', input: { ltcg112A: 225000 }, expected: 12500 },
    ],
  },
  {
    rule_id: 'IN-2026-VDA-CRYPTO-115BBH',
    title: 'Virtual Digital Assets (Crypto) Flat 30% Tax + 1% TDS',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-2', 'ITR-3', 'ITR-5', 'ITR-6', 'ITR-7', 'ScheduleVDA'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 194 (VDA) & Section 393 (1% TDS)',
      legacy_1961: 'Income-tax Act, 1961 — Section 115BBH & Section 194S',
    },
    eligibility_conditions: ['Any transfer of Virtual Digital Assets (crypto, NFTs)'],
    calculation_formula: 'max(0, vdaNetGain) * 0.30 (+ applicable surcharge & 4% cess)',
    exceptions_and_exclusions: [
      'No deduction except cost of acquisition',
      'VDA losses CANNOT be set off against any other income or carried forward',
      'Foreign-exchange crypto custody ALSO triggers Schedule FA (Black Money Act ₹10L penalty)',
    ],
    source_citation: {
      document: 'CBDT ITR-2 Validation Rules AY 2026-27',
      page_or_paragraph: 'Schedule VDA & Schedule FA',
    },
    effective_dates: { from: '2022-04-01', until: null },
    cbdt_defect_category: 'B',
    automated_test_cases: [
      { name: '1L crypto gain = 30,000 base tax + 1,200 cess = 31,200', input: { vdaNetGain: 100000 }, expected: 31200 },
    ],
  },
  {
    rule_id: 'IN-2026-SCHEDULE-FA-BMA',
    title: 'Foreign Assets Mandatory Disclosure (Schedule FA)',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-2', 'ITR-3', 'ScheduleFA', 'ScheduleFSI', 'ScheduleTR1'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 263 + Black Money Act, 2015 Section 43',
      legacy_1961: 'Income-tax Act, 1961 — Section 139(1) 4th Proviso + Black Money Act Section 43',
    },
    eligibility_conditions: ['Resident and Ordinarily Resident (ROR) holding any foreign bank account, equity/ESOP/RSU, property, or foreign crypto exchange account'],
    calculation_formula: 'Mandatory filing in ITR-2/ITR-3 regardless of income level; non-disclosure penalty up to ₹10,00,000 per year',
    exceptions_and_exclusions: ['NRI and RNOR are exempt from Schedule FA'],
    source_citation: {
      document: 'CBDT ITR-2 Validation Rules AY 2026-27 & Black Money Act 2015',
      page_or_paragraph: 'Schedule FA / Section 43',
    },
    effective_dates: { from: '2015-07-01', until: null },
    cbdt_defect_category: 'B',
    automated_test_cases: [
      { name: 'ROR with foreign exchange crypto forced to ITR-2 + Schedule FA', input: { residency: 'ROR', usesForeignCryptoExchange: true }, expected: 'ITR-2' },
    ],
  },
  {
    rule_id: 'IN-2026-AUDIT-44AB-63',
    title: 'Tax Audit Threshold (Business / F&O / Profession)',
    assessment_or_tax_year: ['AY 2026-27 (FY 2025-26)', 'TY 2026-27 (FY 2026-27)'],
    itr_forms_and_schedules: ['ITR-3', 'ITR-5', 'ITR-6', 'PARTA_GEN2', 'Form 3CA/3CB-3CD'],
    act_and_section: {
      current_2025: 'Income-tax Act, 2025 — Section 63',
      legacy_1961: 'Income-tax Act, 1961 — Section 44AB',
    },
    eligibility_conditions: ['Business turnover > ₹1 Cr (or > ₹10 Cr if cash receipts & payments <= 5%)'],
    calculation_formula: 'turnover > (cashReceiptsPercent <= 5 ? 100000000 : 10000000)',
    exceptions_and_exclusions: ['Presumptive 44AD/Sec 58 allowed up to ₹3 Cr (if cash <= 5%)'],
    source_citation: {
      document: 'CBDT ITR-3 Validation Rules AY 2026-27',
      page_or_paragraph: 'Category B — Audit Report 3CA/3CB-3CD',
    },
    effective_dates: { from: '2025-04-01', until: null },
    cbdt_defect_category: 'B',
    automated_test_cases: [
      { name: '12 Cr F&O turnover requires tax audit', input: { foTurnover: 120000000, cashReceiptsPercent: 0 }, expected: true },
    ],
  },
];

export function formatSectionRef(rule: TaxRuleMetadata, era: 'AY_2026_27_ACT_1961' | 'TY_2026_27_ACT_2025'): string {
  return era === 'TY_2026_27_ACT_2025'
    ? `${rule.act_and_section.current_2025} (formerly ${rule.act_and_section.legacy_1961.replace('Income-tax Act, 1961 — ', '')})`
    : `${rule.act_and_section.legacy_1961} (2025 Act: ${rule.act_and_section.current_2025.replace('Income-tax Act, 2025 — ', '')})`;
}
