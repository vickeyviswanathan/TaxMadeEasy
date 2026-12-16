import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import AjvDraft04 from 'ajv-draft-04';
import type { TaxpayerInput } from '../src/rules/types';
import { compareTaxRegimes } from '../src/engine/tax';
import { routeITRForm } from '../src/engine/itrRouter';
import { buildITR3JsonDraft } from '../src/engine/builders/itr3Builder';
import { buildITR4JsonDraft } from '../src/engine/builders/itr4Builder';
import { buildITR5JsonDraft } from '../src/engine/builders/itr5Builder';
import { buildITR6JsonDraft } from '../src/engine/builders/itr6Builder';
import { BUILDERS } from '../src/engine/builders/registry';
import { runCBDTAndNoticeChecks } from '../src/engine/validator';
import { buildCAAdvisoryPack } from '../src/engine/caAdvisor';

function baseInput(overrides: Partial<TaxpayerInput> = {}): TaxpayerInput {
  return {
    era: 'AY_2026_27_ACT_1961',
    taxpayerType: 'individual',
    residency: 'ROR',
    age: 'under_60',
    pan: 'ABCPA1234F',
    fullName: 'Vivek Sharma',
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
    businessMode: 'none',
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
    tdsTotal: 0,
    advanceTaxPaid: 0,
    selfAssessmentTaxPaid: 0,
    ...overrides,
  };
}

function officialValidator(schemaFile: string) {
  const schemaPath = path.resolve(process.cwd(), 'gov_docs/schemas', schemaFile);
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8').replace(/^﻿/, ''));
  const ajv = new AjvDraft04({ allErrors: true, strict: false });
  return ajv.compile(schema);
}

/** Compiling a 0.25–1.1 MB official schema with ajv is slow on cold/parallel runs; give these tests headroom. */
const SCHEMA_TEST_TIMEOUT = 60_000;

describe('Official CBDT ITR-3 JSON Schema Validation (gov_docs/schemas)', () => {
  it('generates an ITR-3 JSON (salary + regular books + F&O loss + intraday + VDA) that validates against ITR-3_2026_Main_V1.1.json', { timeout: SCHEMA_TEST_TIMEOUT }, () => {
    const inp = baseInput({
      grossSalary: 1_800_000,
      otherSourcesInterest: 32_000,
      stcg111A: 50_000,
      ltcg112A: 150_000,
      vdaNetGain: 60_000,
      businessMode: 'regular_books',
      businessTurnover: 5_000_000,
      businessNetProfit: 1_900_000,
      foTurnover: 800_000,
      foNetProfit: -80_000,
      intradayProfit: 45_000,
      tdsTotal: 210_000,
      advanceTaxPaid: 150_000,
      addressProfile: {
        doorNo: '42',
        street: 'MG Road',
        locality: 'Indiranagar',
        city: 'Bengaluru',
        state: '29',
        pincode: '560038',
        dob: '1988-06-15',
        mobile: '9876543210',
        email: 'vivek@example.com',
        fatherName: 'Ramesh Sharma',
        bankAccounts: [
          { ifsc: 'HDFC0001234', accountNumber: '50100234567890', accountType: 'SB', refundPreferred: true },
        ],
      },
      businessBooks: {
        turnover: 5_000_000,
        grossReceipts: 5_000_000,
        purchases: 2_000_000,
        expenses: [
          { label: 'Rent', amount: 300_000 },
          { label: 'Salaries', amount: 600_000 },
          { label: 'Other', amount: 200_000 },
        ],
        netProfitPerBooks: 1_900_000,
        balanceSheet: {
          capital: 2_500_000,
          loans: 500_000,
          fixedAssets: 1_200_000,
          investments: 300_000,
          debtors: 800_000,
          creditors: 400_000,
          cashBank: 1_100_000,
        },
        partners: [],
      },
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-3');
    const itr3Json = buildITR3JsonDraft(inp, comp);

    const validate = officialValidator('ITR-3_2026_Main_V1.1.json');
    const ok = validate(itr3Json);
    if (!ok) console.error('ITR-3 AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);
  });
});

describe('Official CBDT ITR-4 JSON Schema Validation (gov_docs/schemas)', () => {
  it('generates an ITR-4 JSON for a 44AD trader with mixed cash/digital receipts that validates against ITR-4_2026_Main_V1.1.json', { timeout: SCHEMA_TEST_TIMEOUT }, () => {
    // 25% cash -> 8% on 1,000,000 = 80,000; 6% on 3,000,000 = 180,000; deemed = 260,000
    const inp = baseInput({
      grossSalary: 600_000,
      businessMode: 'presumptive_44ad',
      businessTurnover: 4_000_000,
      businessNetProfit: 260_000,
      cashReceiptsPercent: 25,
      otherSourcesInterest: 12_000,
      tdsTotal: 5_000,
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-4');
    const itr4Json = buildITR4JsonDraft(inp, comp);

    const validate = officialValidator('ITR-4_2026_Main_V1.1.json');
    const ok = validate(itr4Json);
    if (!ok) console.error('ITR-4 (44AD) AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);

    // Deemed-income math wired into ScheduleBP
    const bp = (itr4Json as any).ITR.ITR4.ScheduleBP.PersumptiveInc44AD;
    expect(bp.GrsTotalTrnOverInCash).toBe(1_000_000);
    expect(bp.PersumptiveInc44AD8Per).toBe(80_000);
    expect(bp.PersumptiveInc44AD6Per).toBe(180_000);
    expect(bp.TotPersumptiveInc44AD).toBe(260_000);
  });

  it('generates an ITR-4 JSON for a 44ADA professional (50% deemed) that validates against ITR-4_2026_Main_V1.1.json', { timeout: SCHEMA_TEST_TIMEOUT }, () => {
    const inp = baseInput({
      businessMode: 'presumptive_44ada',
      businessTurnover: 3_000_000,
      businessNetProfit: 1_500_000,
      sec80C_123: 150_000,
      addressProfile: {
        locality: 'Kothrud',
        city: 'Pune',
        state: '27',
        pincode: '411038',
        dob: '1992-03-20',
        mobile: '9898989898',
        email: 'pro@example.com',
        bankAccounts: [
          { ifsc: 'ICIC0000456', accountNumber: '045601501234', accountType: 'CA', refundPreferred: true },
        ],
      },
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-4');
    const itr4Json = buildITR4JsonDraft(inp, comp);

    const validate = officialValidator('ITR-4_2026_Main_V1.1.json');
    const ok = validate(itr4Json);
    if (!ok) console.error('ITR-4 (44ADA) AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);

    const bp = (itr4Json as any).ITR.ITR4.ScheduleBP.PersumptiveInc44ADA;
    expect(bp.GrsReceipt).toBe(3_000_000);
    expect(bp.TotPersumptiveInc44ADA).toBe(1_500_000);
  });
});

describe('Builder registry', () => {
  it('registers ITR-1 through ITR-4 builders', () => {
    expect(typeof BUILDERS['ITR-1']).toBe('function');
    expect(typeof BUILDERS['ITR-2']).toBe('function');
    expect(typeof BUILDERS['ITR-3']).toBe('function');
    expect(typeof BUILDERS['ITR-4']).toBe('function');
  });
});

describe('Official CBDT ITR-5 / ITR-6 / ITR-7 JSON Schema Validation (gov_docs/schemas)', () => {
  it('generates an ITR-5 JSON (partnership firm with partners, remuneration & interest) that validates against ITR-5_2026_Main_V1.1.json', { timeout: SCHEMA_TEST_TIMEOUT }, async () => {
    const { buildITR5JsonDraft } = await import('../src/engine/builders/itr5Builder');
    const inp = baseInput({
      taxpayerType: 'firm_llp',
      pan: 'AAEFP1234K',
      fullName: 'Sharma & Associates',
      businessMode: 'regular_books',
      businessTurnover: 8_000_000,
      businessNetProfit: 3_500_000,
      otherSourcesInterest: 40_000,
      tdsTotal: 100_000,
      advanceTaxPaid: 200_000,
      entityProfile: { dateOfIncorporation: '2012-07-01' },
      addressProfile: {
        doorNo: '7',
        locality: 'MG Road',
        city: 'Bengaluru',
        state: '29',
        pincode: '560001',
        mobile: '9876543210',
        email: 'firm@example.com',
        bankAccounts: [
          { ifsc: 'HDFC0001234', accountNumber: '50100234567890', accountType: 'CA', refundPreferred: true },
        ],
      },
      businessBooks: {
        turnover: 8_000_000,
        grossReceipts: 8_000_000,
        purchases: 3_000_000,
        expenses: [
          { label: 'Rent', amount: 400_000 },
          { label: 'Staff salaries', amount: 900_000 },
        ],
        netProfitPerBooks: 3_500_000,
        balanceSheet: {
          capital: 3_000_000,
          loans: 800_000,
          fixedAssets: 1_500_000,
          investments: 200_000,
          debtors: 600_000,
          creditors: 350_000,
          cashBank: 850_000,
        },
        partners: [
          { name: 'Vivek Sharma', pan: 'AAAPA1234A', sharePercent: 60, remuneration: 300_000, interestOnCapital: 120_000 },
          { name: 'Rita Sharma', pan: 'BBBPB1234B', sharePercent: 40, remuneration: 200_000, interestOnCapital: 80_000 },
        ],
      },
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-5');
    const itr5Json = buildITR5JsonDraft(inp, comp);

    const validate = officialValidator('ITR-5_2026_Main_V1.1.json');
    const ok = validate(itr5Json);
    if (!ok) console.error('ITR-5 AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);

    const gen2 = (itr5Json as any).ITR.ITR5.PartA_GEN2;
    expect(gen2.PartnerOrMemberInfo).toHaveLength(2);
    expect(gen2.PartnerOrMemberInfo[0].RemunerationPaid).toBe(300_000);
    const pl = (itr5Json as any).ITR.ITR5.PARTA_PL.DebitsToPL.DebitPlAcnt;
    expect(pl.SalRemuneration).toBe(500_000);
    expect(pl.InterestExpdrtDtls.ResPartners).toBe(200_000);
  });

  it('generates an ITR-6 JSON (private company with CIN & MAT book profit) that validates against ITR-6_2026_Main_V1.0.json', { timeout: SCHEMA_TEST_TIMEOUT }, async () => {
    const { buildITR6JsonDraft } = await import('../src/engine/builders/itr6Builder');
    const inp = baseInput({
      taxpayerType: 'company',
      pan: 'AAACS1234C',
      fullName: 'Acme Technologies Pvt Ltd',
      businessMode: 'regular_books',
      businessTurnover: 12_000_000,
      businessNetProfit: 4_000_000,
      otherSourcesInterest: 60_000,
      dividends: 20_000,
      tdsTotal: 300_000,
      advanceTaxPaid: 400_000,
      entityProfile: {
        cin: 'U72900KA2010PTC123456',
        dateOfIncorporation: '2010-04-01',
        matBookProfit: 4_200_000,
      },
      addressProfile: {
        locality: 'Whitefield',
        city: 'Bengaluru',
        state: '29',
        pincode: '560066',
        mobile: '9876543211',
        email: 'cfo@example.com',
        bankAccounts: [
          { ifsc: 'ICIC0000456', accountNumber: '045601501234', accountType: 'CA', refundPreferred: true },
        ],
      },
      businessBooks: {
        turnover: 12_000_000,
        grossReceipts: 12_000_000,
        purchases: 5_000_000,
        expenses: [
          { label: 'Cloud hosting', amount: 600_000 },
          { label: 'Salaries', amount: 2_400_000 },
        ],
        netProfitPerBooks: 4_000_000,
        balanceSheet: {
          capital: 5_000_000,
          loans: 1_500_000,
          fixedAssets: 3_000_000,
          investments: 500_000,
          debtors: 1_200_000,
          creditors: 700_000,
          cashBank: 2_300_000,
        },
        partners: [],
      },
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-6');
    const itr6Json = buildITR6JsonDraft(inp, comp);

    const validate = officialValidator('ITR-6_2026_Main_V1.0.json');
    const ok = validate(itr6Json);
    if (!ok) console.error('ITR-6 AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);

    const itr6 = (itr6Json as any).ITR.ITR6;
    expect(itr6.PartA_GEN1.OrgFirmInfo.CINissuedByMCA).toBe('U72900KA2010PTC123456');
    expect(itr6.ScheduleMAT.BookProfUs115JB).toBe(4_200_000);
    expect(itr6.PartB_TTI.ComputationOfTaxLiability.TaxPayableOnDeemedTI.TaxDeemedTISec115JB).toBe(630_000);
  });

  it('generates an ITR-7 JSON (public charitable trust, Sec 11 exemption) that validates against ITR-7_2026_Main_V0.1.json', { timeout: SCHEMA_TEST_TIMEOUT }, async () => {
    const { buildITR7JsonDraft } = await import('../src/engine/builders/itr7Builder');
    const inp = baseInput({
      taxpayerType: 'trust_aop',
      pan: 'AAATT1234E',
      fullName: 'Sharma Charitable Trust',
      otherSourcesInterest: 180_000,
      dividends: 25_000,
      tdsTotal: 20_000,
      entityProfile: {
        trustType: 'public charitable trust',
        registrationNumber: 'REG/12AB/2015/123',
        dateOfIncorporation: '2015-06-01',
      },
      addressProfile: {
        locality: 'Jayanagar',
        city: 'Bengaluru',
        state: '29',
        pincode: '560041',
        mobile: '9876543212',
        email: 'trust@example.com',
        bankAccounts: [
          { ifsc: 'SBIN0004321', accountNumber: '30123456789', accountType: 'SB', refundPreferred: true },
        ],
      },
      businessBooks: {
        turnover: 0,
        grossReceipts: 0,
        purchases: 0,
        expenses: [],
        netProfitPerBooks: 0,
        balanceSheet: {
          capital: 2_000_000,
          loans: 0,
          fixedAssets: 800_000,
          investments: 1_000_000,
          debtors: 0,
          creditors: 50_000,
          cashBank: 250_000,
        },
        partners: [],
      },
    });
    const comp = compareTaxRegimes(inp);
    expect(routeITRForm(inp, comp.new.grossTotalIncome).form).toBe('ITR-7');
    const itr7Json = buildITR7JsonDraft(inp, comp);

    const validate = officialValidator('ITR-7_2026_Main_V0.1.json');
    const ok = validate(itr7Json);
    if (!ok) console.error('ITR-7 AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);

    const itr7 = (itr7Json as any).ITR.ITR7;
    expect(itr7.PartA_GEN1.OrgFirmInfo.StatusOrCompanyType).toBe('5');
    expect(itr7.PartA_GEN1.OrgFirmInfo.SubStatus).toBe('5v');
    expect(itr7.ScheduleAI.InterestIncome).toBe(180_000);
  });
});

describe('Phase 1c — Entity tax-rate engine (firm 30% / company 25-30% + MAT / trust MMR)', () => {
  it('taxes a partnership firm at flat 30% + 4% cess, with a single honest computation (savings = 0)', () => {
    const inp = baseInput({
      taxpayerType: 'firm_llp',
      pan: 'AAEFP1234K',
      fullName: 'Sharma & Associates',
      businessMode: 'regular_books',
      businessTurnover: 8_000_000,
      businessNetProfit: 3_500_000,
      otherSourcesInterest: 40_000,
      tdsTotal: 100_000,
      advanceTaxPaid: 200_000,
    });
    const comp = compareTaxRegimes(inp);
    // Taxable = 3,500,000 + 40,000 = 3,540,000 → 30% = 1,062,000; cess 42,480 → 1,104,480
    expect(comp.new.totalTaxableIncome).toBe(3_540_000);
    expect(comp.new.normalSlabTax).toBe(1_062_000);
    expect(comp.new.surcharge).toBe(0);
    expect(comp.new.totalTaxPayable).toBe(1_104_480);
    expect(comp.old).toBe(comp.new); // same single computation mirrored
    expect(comp.savings).toBe(0);
    expect(comp.new.netPayableOrRefund).toBe(1_104_480 - 300_000);
    expect(comp.new.ruleTrace.some(t => t.includes('flat rate'))).toBe(true);
  });

  it('applies 12% surcharge to a firm above ₹1 Cr total income', () => {
    const inp = baseInput({
      taxpayerType: 'firm_llp',
      pan: 'AAEFP1234K',
      businessMode: 'regular_books',
      businessTurnover: 50_000_000,
      businessNetProfit: 20_000_000,
    });
    const comp = compareTaxRegimes(inp);
    // 2 Cr × 30% = 60,00,000; surcharge 12% = 7,20,000; cess 4% of 67,20,000 = 2,68,800 → 69,88,800
    expect(comp.new.normalSlabTax).toBe(6_000_000);
    expect(comp.new.surcharge).toBe(720_000);
    expect(comp.new.totalTaxPayable).toBe(6_988_800);
  });

  it('taxes a domestic company at 25% when gross receipts ≤ ₹400 Cr (ITR-6 PDF Annexure 2)', () => {
    const inp = baseInput({
      taxpayerType: 'company',
      pan: 'AAACS1234C',
      businessMode: 'regular_books',
      businessTurnover: 12_000_000,
      businessNetProfit: 4_000_000,
      otherSourcesInterest: 60_000,
      dividends: 20_000,
      tdsTotal: 300_000,
      advanceTaxPaid: 400_000,
      entityProfile: { matBookProfit: 4_200_000 },
    });
    const comp = compareTaxRegimes(inp);
    // Taxable = 40,80,000 × 25% = 10,20,000 + cess 40,800 = 10,60,800; MAT = 6,55,200 → normal higher
    expect(comp.new.totalTaxableIncome).toBe(4_080_000);
    expect(comp.new.normalSlabTax).toBe(1_020_000);
    expect(comp.new.totalTaxPayable).toBe(1_060_800);
    expect(comp.new.ruleTrace.some(t => t.includes('25%'))).toBe(true);
    expect(comp.new.ruleTrace.some(t => t.includes('MAT not payable'))).toBe(true);
  });

  it('taxes a domestic company at 30% when gross receipts exceed ₹400 Cr', () => {
    const inp = baseInput({
      taxpayerType: 'company',
      pan: 'AAACS1234C',
      businessMode: 'regular_books',
      businessTurnover: 4_100_000_000,
      businessNetProfit: 4_000_000,
      otherSourcesInterest: 60_000,
      dividends: 20_000,
    });
    const comp = compareTaxRegimes(inp);
    // 40,80,000 × 30% = 12,24,000 + cess 48,960 = 12,72,960
    expect(comp.new.normalSlabTax).toBe(1_224_000);
    expect(comp.new.totalTaxPayable).toBe(1_272_960);
  });

  it('applies MAT u/s 115JB when 15% of book profit exceeds normal tax (higher-of)', { timeout: SCHEMA_TEST_TIMEOUT }, () => {
    const inp = baseInput({
      taxpayerType: 'company',
      pan: 'AAACS1234C',
      businessMode: 'regular_books',
      businessTurnover: 5_000_000,
      businessNetProfit: 100_000,
      entityProfile: { matBookProfit: 4_000_000 },
    });
    const comp = compareTaxRegimes(inp);
    // Normal: 1,00,000 × 30%? turnover ≤400Cr → 25% = 25,000 + cess = 26,000.
    // MAT: 40,00,000 × 15% = 6,00,000 + cess 24,000 = 6,24,000 → MAT wins.
    expect(comp.new.normalSlabTax).toBe(25_000);
    expect(comp.new.totalTaxPayable).toBe(624_000);
    expect(comp.new.ruleTrace.some(t => t.includes('MAT u/s 115JB applies'))).toBe(true);
    expect(comp.new.ruleTrace.some(t => t.includes('MAT credit'))).toBe(true);

    // The ITR-6 draft must still validate with the MAT-driven figures.
    const itr6Json = buildITR6JsonDraft(inp, comp);
    const validate = officialValidator('ITR-6_2026_Main_V1.0.json');
    const ok = validate(itr6Json);
    if (!ok) console.error('ITR-6 (MAT) AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);
    const tti = (itr6Json as any).ITR.ITR6.PartB_TTI.ComputationOfTaxLiability;
    expect(tti.TaxPayableOnDeemedTI.TaxDeemedTISec115JB).toBe(600_000);
    expect(tti.GrossTaxPayable).toBe(624_000);
  });

  it('taxes a trust/AOP at MMR 30% (documented simplification)', () => {
    const inp = baseInput({
      taxpayerType: 'trust_aop',
      pan: 'AAATT1234E',
      otherSourcesInterest: 180_000,
      dividends: 25_000,
      tdsTotal: 20_000,
    });
    const comp = compareTaxRegimes(inp);
    // 2,05,000 × 30% = 61,500 + cess 2,460 = 63,960
    expect(comp.new.totalTaxableIncome).toBe(205_000);
    expect(comp.new.normalSlabTax).toBe(61_500);
    expect(comp.new.totalTaxPayable).toBe(63_960);
    expect(comp.savings).toBe(0);
  });

  it('emits entity-corrected ITR-5 figures that still validate against the official ITR-5 schema', { timeout: SCHEMA_TEST_TIMEOUT }, () => {
    const inp = baseInput({
      taxpayerType: 'firm_llp',
      pan: 'AAEFP1234K',
      fullName: 'Sharma & Associates',
      businessMode: 'regular_books',
      businessTurnover: 8_000_000,
      businessNetProfit: 3_500_000,
      otherSourcesInterest: 40_000,
      tdsTotal: 100_000,
      advanceTaxPaid: 200_000,
      addressProfile: {
        bankAccounts: [{ ifsc: 'HDFC0001234', accountNumber: '50100234567890', accountType: 'CA', refundPreferred: true }],
      },
      businessBooks: {
        turnover: 8_000_000,
        grossReceipts: 8_000_000,
        purchases: 3_000_000,
        expenses: [],
        netProfitPerBooks: 3_500_000,
        balanceSheet: { capital: 3_000_000, loans: 0, fixedAssets: 0, investments: 0, debtors: 0, creditors: 0, cashBank: 0 },
        partners: [
          { name: 'Vivek Sharma', pan: 'AAAPA1234A', sharePercent: 60, remuneration: 300_000, interestOnCapital: 120_000 },
        ],
      },
    });
    const comp = compareTaxRegimes(inp);
    const itr5Json = buildITR5JsonDraft(inp, comp);
    const validate = officialValidator('ITR-5_2026_Main_V1.1.json');
    const ok = validate(itr5Json);
    if (!ok) console.error('ITR-5 (entity-rate) AJV Errors:', JSON.stringify(validate.errors, null, 2));
    expect(ok).toBe(true);
    const tti = (itr5Json as any).ITR.ITR5.PartB_TTI.ComputationOfTaxLiability;
    expect(tti.TaxPayableOnTI.TaxAtNormalRates).toBe(1_062_000);
    expect(tti.TaxPayableOnTI.GrossTaxLiability).toBe(1_104_480);
  });

  it('gives entity advisory text without regime-savings claims', () => {
    const inp = baseInput({
      taxpayerType: 'company',
      pan: 'AAACS1234C',
      businessMode: 'regular_books',
      businessTurnover: 12_000_000,
      businessNetProfit: 4_000_000,
    });
    const comp = compareTaxRegimes(inp);
    const route = routeITRForm(inp, comp.new.grossTotalIncome);
    const risk = runCBDTAndNoticeChecks(inp, comp, route);
    const pack = buildCAAdvisoryPack(inp, comp, route, risk);
    expect(pack.headline).not.toContain('Regime');
    expect(pack.headline).toContain('25%/30%');
    expect(pack.actions.some(a => /Regime \(saves/i.test(a.title))).toBe(false);
    expect(pack.aiExplanationPrompt).toContain('no regime choice');
  });
});
