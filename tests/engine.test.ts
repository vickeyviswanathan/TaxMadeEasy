import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import AjvDraft04 from 'ajv-draft-04';
import type { TaxpayerInput } from '../src/rules/types';
import { compareTaxRegimes } from '../src/engine/tax';
import { routeITRForm } from '../src/engine/itrRouter';
import { runCBDTAndNoticeChecks } from '../src/engine/validator';
import { buildCAAdvisoryPack, buildITR1JsonDraft } from '../src/engine/caAdvisor';
import { buildITR2JsonDraft } from '../src/engine/itr2Builder';
import { parseAisOrPrefillJson, parseFormText } from '../src/engine/parsers/localParser';
import { extractFromDocumentText } from '../src/engine/parsers/documentExtractors';

function baseInput(overrides: Partial<TaxpayerInput> = {}): TaxpayerInput {
  return {
    era: 'AY_2026_27_ACT_1961',
    taxpayerType: 'individual',
    residency: 'ROR',
    age: 'under_60',
    pan: 'ABCPA1234F',
    fullName: 'Vivek Sharma',
    grossSalary: 1_275_000,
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

describe('Deterministic Tax Computation Engine', () => {
  it('gives zero tax at ₹12.75L salary in New Regime (₹75k std ded + ₹60k rebate u/s 87A/156)', () => {
    const res = compareTaxRegimes(baseInput({ grossSalary: 1_275_000 }));
    expect(res.new.standardDeduction).toBe(75_000);
    expect(res.new.normalTaxableIncome).toBe(1_200_000);
    expect(res.new.rebate).toBe(60_000);
    expect(res.new.totalTaxPayable).toBe(0);
    expect(res.recommended).toBe('new');
  });

  it('applies marginal relief above ₹12L taxable income in New Regime', () => {
    // 12,95,000 gross - 75,000 std ded = 12,20,000 taxable -> slab tax 63,000 -> capped to 20,000 + 4% cess = 20,800
    const res = compareTaxRegimes(baseInput({ grossSalary: 1_295_000 }));
    expect(res.new.normalTaxableIncome).toBe(1_220_000);
    expect(res.new.taxAfterRebate).toBe(20_000);
    expect(res.new.totalTaxPayable).toBe(20_800);
  });

  it('does NOT allow 87A/156 rebate against special-rate VDA (30%) or LTCG 112A (>1.25L)', () => {
    const res = compareTaxRegimes(baseInput({ grossSalary: 500_000, vdaNetGain: 100_000, ltcg112A: 225_000 }));
    // Normal taxable = 425k -> base tax 1250 -> rebated to 0.
    // Special tax = VDA 30,000 + LTCG (100k * 12.5% = 12,500) = 42,500. + 4% cess = 44,200.
    expect(res.new.specialRateTax).toBe(42_500);
    expect(res.new.totalTaxPayable).toBe(44_200);
  });

  it('caps Old Regime 80C/123 at ₹1.5L and applies Old vs New comparison accurately', () => {
    const res = compareTaxRegimes(
      baseInput({
        grossSalary: 1_800_000,
        netHousePropertyIncome: -200_000,
        hraExemption: 360_000,
        sec80C_123: 250_000,
        sec80D_126_self: 25_000,
        sec80D_126_parents: 50_000,
        parentsSeniorCitizen: true,
        sec80CCD1B_npsSelf: 50_000,
      })
    );
    expect(res.old.chapterVIADeductions).toBe(275_000); // 150k + 25k + 50k + 50k
    expect(res.old.totalTaxPayable).toBeLessThan(res.new.totalTaxPayable);
    expect(res.recommended).toBe('old');
  });
});

describe('ITR-1 through ITR-7 Form Router', () => {
  it('routes salaried resident with LTCG 112A <= 1.25L and 2 properties to ITR-1', () => {
    const inp = baseInput({ grossSalary: 1_200_000, ltcg112A: 120_000, housePropertyCount: 2 });
    const route = routeITRForm(inp, 1_320_000);
    expect(route.form).toBe('ITR-1');
  });

  it('escalates to ITR-2 when LTCG 112A > 1.25L or foreign crypto exchange is used', () => {
    const inp = baseInput({ grossSalary: 1_200_000, usesForeignCryptoExchange: true, vdaNetGain: 50_000 });
    const route = routeITRForm(inp, 1_250_000);
    expect(route.form).toBe('ITR-2');
    expect(route.requiredSchedules).toContain('ScheduleFA');
    expect(route.requiredSchedules).toContain('ScheduleVDA');
  });

  it('routes F&O trading to ITR-3 and presumptive business within 50L to ITR-4', () => {
    expect(routeITRForm(baseInput({ foTurnover: 500_000, foNetProfit: 80_000 }), 1_355_000).form).toBe('ITR-3');
    expect(routeITRForm(baseInput({ businessMode: 'presumptive_44ada', businessNetProfit: 1_500_000, grossSalary: 0 }), 1_500_000).form).toBe('ITR-4');
  });

  it('routes firms, companies, and trusts to ITR-5, ITR-6, and ITR-7', () => {
    expect(routeITRForm(baseInput({ taxpayerType: 'firm_llp' }), 2_000_000).form).toBe('ITR-5');
    expect(routeITRForm(baseInput({ taxpayerType: 'company' }), 5_000_000).form).toBe('ITR-6');
    expect(routeITRForm(baseInput({ taxpayerType: 'trust_aop' }), 1_000_000).form).toBe('ITR-7');
  });
});

describe('CBDT Category A/B/D Validator & Notice-Risk Checks', () => {
  it('flags foreign crypto exchange dual Schedule VDA + Schedule FA risk, AIS mismatch, and VDA loss rule', () => {
    const inp = baseInput({
      grossSalary: 1_500_000,
      aisSalary: 1_650_000,
      vdaNetGain: 100_000,
      vdaLoss: 40_000,
      usesForeignCryptoExchange: true,
    });
    const comp = compareTaxRegimes(inp);
    const route = routeITRForm(inp, comp.new.grossTotalIncome);
    const risk = runCBDTAndNoticeChecks(inp, comp, route);

    expect(risk.findings.some(f => f.id === 'CAT-B-AIS-MISMATCH')).toBe(true);
    expect(risk.findings.some(f => f.id === 'CAT-B-CRYPTO-FA-DUAL')).toBe(true);
    expect(risk.findings.some(f => f.id === 'CAT-D-VDA-LOSS-NO-SETOFF')).toBe(true);
    expect(risk.level).toBe('MEDIUM');
  });
});

describe('Official CBDT ITR-1 & ITR-2 JSON Schema Validation (gov_docs/schemas)', () => {
  it('generates an ITR-1 JSON that validates cleanly against official ITR-1_2026_Main_V1.1.json', { timeout: 60_000 }, () => {
    const schemaPath = path.resolve(process.cwd(), 'gov_docs/schemas/ITR-1_2026_Main_V1.1.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8').replace(/^\uFEFF/, ''));

    const inp = baseInput({ grossSalary: 1_500_000, otherSourcesInterest: 45_000, tdsTotal: 110_000 });
    const comp = compareTaxRegimes(inp);
    const itr1Json = buildITR1JsonDraft(inp, comp);

    const ajv = new AjvDraft04({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    const ok = validate(itr1Json);
    if (!ok) console.error('ITR-1 AJV Errors:', validate.errors);
    expect(ok).toBe(true);
  });

  it('generates an ITR-2 JSON that validates cleanly against official ITR-2_2026_Main_V1.2.json', { timeout: 60_000 }, () => {
    const schemaPath = path.resolve(process.cwd(), 'gov_docs/schemas/ITR-2_2026_Main_V1.2.json');
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf-8').replace(/^\uFEFF/, ''));

    const inp = baseInput({
      grossSalary: 2_400_000,
      stcg111A: 90_000,
      ltcg112A: 240_000,
      vdaNetGain: 120_000,
      usesForeignCryptoExchange: true,
      hasForeignAssetsOrIncome: true,
      tdsTotal: 340_000,
    });
    const comp = compareTaxRegimes(inp);
    const itr2Json = buildITR2JsonDraft(inp, comp);

    const ajv = new AjvDraft04({ allErrors: true, strict: false });
    const validate = ajv.compile(schema);
    const ok = validate(itr2Json);
    if (!ok) console.error('ITR-2 AJV Errors:', validate.errors);
    expect(ok).toBe(true);
  });
});

describe('All 6 Local Document Extractors (Bank, CAS, Form 16, 26AS/AIS, 80G, Rent Agreement)', () => {
  it('extracts Bank Statement interest, dividends, and SFT >10L deposit flag', () => {
    const res = extractFromDocumentText(
      'Statement of Account IFSC HDFC0001234\nSavings Bank Interest 14,250\nFD Interest 32,000\nACH Cr Dividend 6,500\nCash Deposit 12,50,000',
      'hdfc_statement.pdf'
    );
    expect(res.detectedType).toBe('bank_statement');
    expect(res.patch.otherSourcesInterest).toBe(46_250);
    expect(res.patch.dividends).toBe(6_500);
    expect(res.patch.highValueTxnFlag).toBe(true);
  });

  it('extracts CAS MF LTCG, STCG, and ELSS 80C', () => {
    const res = extractFromDocumentText(
      'CAMS Consolidated Account Statement\nLong-Term Capital Gain: 1,85,000\nShort-Term Capital Gain: 42,000\nELSS Tax Saver Fund SIP Amount 75,000',
      'cams_cas.pdf'
    );
    expect(res.detectedType).toBe('cas_statement');
    expect(res.patch.ltcg112A).toBe(185_000);
    expect(res.patch.stcg111A).toBe(42_000);
    expect(res.patch.sec80C_123).toBe(75_000);
  });

  it('extracts 80G Donation receipt (50% vs 100% + Donee PAN)', () => {
    const res = extractFromDocumentText(
      'Donation Receipt u/s 80G\nDonee PAN: AAACT1234D\nAmount Received: Rs. 40,000',
      'donation_80g.pdf'
    );
    expect(res.detectedType).toBe('donation_80g');
    expect(res.patch.sec80G_donations).toBe(20_000);
  });

  it('extracts Rent Agreement (2026 Bengaluru 50% metro + flags missing Landlord PAN > ₹1L)', () => {
    const res = extractFromDocumentText(
      'Leave and Licence Rent Agreement — Bengaluru\nMonthly Rent: Rs. 25,000',
      'rent_agreement.pdf'
    );
    expect(res.detectedType).toBe('rent_agreement');
    expect(res.patch.hraExemption).toBe(300_000);
    expect(res.warnings.some(w => /Landlord PAN/i.test(w))).toBe(true);
  });

  it('extracts Form 26AS / AIS TDS and Sec 194S Crypto TDS', () => {
    const res = extractFromDocumentText(
      'Form 26AS TRACES Statement\nTotal Tax Deducted: 2,45,000\nSection 194S Virtual Digital Asset TDS: 1,200',
      'form26as.pdf'
    );
    expect(res.detectedType).toBe('form26as_or_ais');
    expect(res.patch.form26asTds).toBe(245_000);
    expect(res.patch.vdaTds194S).toBe(1_200);
  });
});

describe('Local Parsers & CA Advisory Pack', () => {
  it('parses AIS JSON and Form 16 text locally', () => {
    const ais = parseAisOrPrefillJson(
      JSON.stringify({ aisData: [{ category: 'Salary (192)', amount: 1800000, tds: 210000 }, { category: 'Savings Interest', amount: 18500 }] }),
      'ais.json'
    );
    expect(ais.patch.aisSalary).toBe(1_800_000);
    expect(ais.patch.aisInterest).toBe(18_500);
    expect(ais.patch.form26asTds).toBe(210_000);

    const f16 = parseFormText('PAN: ABCDE1234F\nGross Salary: 18,00,000\nSection 80C: 1,50,000\nTotal Tax Deducted: 2,10,000', 'form16.txt');
    expect(f16.patch.pan).toBe('ABCDE1234F');
    expect(f16.patch.grossSalary).toBe(1_800_000);
    expect(f16.patch.sec80C_123).toBe(150_000);

    const inp = baseInput({ ...f16.patch, ...ais.patch });
    const comp = compareTaxRegimes(inp);
    const route = routeITRForm(inp, comp.new.grossTotalIncome);
    const risk = runCBDTAndNoticeChecks(inp, comp, route);
    const pack = buildCAAdvisoryPack(inp, comp, route, risk);
    expect(pack.actions.length).toBeGreaterThan(0);
    expect(pack.itr1JsonDraft).not.toBeNull();
  });

  it('applies homeLoanInterest u/s 24(b) (capped at ₹2L) in Old Regime only, without double-counting', () => {
    const withLoan = compareTaxRegimes(baseInput({ grossSalary: 1_500_000, homeLoanInterest: 250_000 }));
    const withoutLoan = compareTaxRegimes(baseInput({ grossSalary: 1_500_000, homeLoanInterest: 0 }));
    // Old Regime reduces taxable income by ₹2,00,000 cap; New Regime disallows it
    expect(withoutLoan.old.normalTaxableIncome - withLoan.old.normalTaxableIncome).toBe(200_000);
    expect(withLoan.new.normalTaxableIncome).toBe(withoutLoan.new.normalTaxableIncome);

    // Explicit netHousePropertyIncome takes precedence (no double-counting)
    const explicit = compareTaxRegimes(baseInput({ grossSalary: 1_500_000, netHousePropertyIncome: -150_000, homeLoanInterest: 200_000 }));
    expect(withoutLoan.old.normalTaxableIncome - explicit.old.normalTaxableIncome).toBe(150_000);
  });
});
