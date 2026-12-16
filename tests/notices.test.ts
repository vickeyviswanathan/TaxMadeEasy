import { describe, expect, it } from 'vitest';
import type { TaxpayerInput } from '../src/rules/types';
import { compareTaxRegimes } from '../src/engine/tax';
import { routeITRForm } from '../src/engine/itrRouter';
import { runCBDTAndNoticeChecks, type NoticeRiskReport } from '../src/engine/validator';
import { assessNotices, computeAisDeltas, NOTICE_CATALOG, type NoticeContext } from '../src/engine/notices';
import {
  NOTICE_CASES_KEY,
  STORAGE_KEY,
  loadNoticeCases,
  saveNoticeCases,
  type NoticeCaseEntry,
  type StorageLike,
} from '../src/state/persistence';

function baseInput(overrides: Partial<TaxpayerInput> = {}): TaxpayerInput {
  return {
    era: 'AY_2026_27_ACT_1961',
    taxpayerType: 'individual',
    residency: 'ROR',
    age: 'under_60',
    pan: 'ABCDE1234F',
    fullName: 'Vivek Viswanathan',
    grossSalary: 1_500_000,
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

function ctxFor(input: TaxpayerInput): NoticeContext {
  const comparison = compareTaxRegimes(input);
  const routing = routeITRForm(input, comparison.new.grossTotalIncome);
  const noticeReport = runCBDTAndNoticeChecks(input, comparison, routing);
  return { input, comparison, noticeReport };
}

function cleanReport(): NoticeRiskReport {
  return ctxFor(baseInput()).noticeReport;
}

describe('Notice catalog — triggers', () => {
  it('infers nothing on a clean notice-risk report', () => {
    const ctx = ctxFor(baseInput());
    const assessments = assessNotices(ctx.input, ctx.comparison, ctx.noticeReport);
    expect(assessments).toHaveLength(0);
    expect(ctx.noticeReport.findings).toHaveLength(0);
  });

  it('maps CAT-B-AIS-MISMATCH to 143(1)(a) + AIS feedback, and never on a clean report', () => {
    const ctx = ctxFor(baseInput({ aisSalary: 1_650_000 }));
    const assessments = assessNotices(ctx.input, ctx.comparison, ctx.noticeReport);
    const ids = assessments.map(a => a.notice.id);
    expect(ids).toContain('SEC-143-1-A');
    expect(ids).toContain('AIS-TIS-FEEDBACK');
    const a143 = assessments.find(a => a.notice.id === 'SEC-143-1-A');
    expect(a143?.basisFindings).toContain('CAT-B-AIS-MISMATCH');

    const clean = ctxFor(baseInput());
    const cleanIds = assessNotices(clean.input, clean.comparison, clean.noticeReport).map(a => a.notice.id);
    expect(cleanIds).not.toContain('SEC-143-1-A');
    expect(cleanIds).not.toContain('AIS-TIS-FEEDBACK');
  });

  it('maps missing tax audit (CAT-B-TAX-AUDIT) and missing Form 67 to 139(9)', () => {
    const auditCtx = ctxFor(
      baseInput({ businessMode: 'regular_books', businessTurnover: 20_000_000, businessNetProfit: 1_000_000, cashReceiptsPercent: 50 })
    );
    expect(assessNotices(auditCtx.input, auditCtx.comparison, auditCtx.noticeReport).map(a => a.notice.id)).toContain('SEC-139-9');

    const f67Ctx = ctxFor(baseInput({ foreignIncome: 200_000, foreignTaxPaid: 30_000, filedForm67: false }));
    expect(assessNotices(f67Ctx.input, f67Ctx.comparison, f67Ctx.noticeReport).map(a => a.notice.id)).toContain('SEC-139-9');
  });

  it('maps high-value SFT flag and foreign crypto to 148 + 131/133(6) watch items', () => {
    const sftCtx = ctxFor(baseInput({ highValueTxnFlag: true }));
    const sftIds = assessNotices(sftCtx.input, sftCtx.comparison, sftCtx.noticeReport).map(a => a.notice.id);
    expect(sftIds).toContain('SEC-148');
    expect(sftIds).toContain('SEC-131-133-6');

    const cryptoCtx = ctxFor(baseInput({ usesForeignCryptoExchange: true, vdaNetGain: 100_000 }));
    const cryptoIds = assessNotices(cryptoCtx.input, cryptoCtx.comparison, cryptoCtx.noticeReport).map(a => a.notice.id);
    expect(cryptoIds).toContain('SEC-131-133-6');
    expect(cryptoIds).toContain('SEC-148');
  });

  it('flags prior defective history as a 139(9) watch even without other findings', () => {
    const ctx = ctxFor(baseInput({ hasLateOrDefectiveHistory: true }));
    expect(assessNotices(ctx.input, ctx.comparison, ctx.noticeReport).map(a => a.notice.id)).toContain('SEC-139-9');
  });
});

describe('Notice drafts — interpolation & statutory text', () => {
  it('interpolates actual AIS mismatch rupee deltas into the 143(1)(a) and AIS drafts', () => {
    const input = baseInput({
      grossSalary: 2_400_000,
      otherSourcesInterest: 65_000,
      aisSalary: 2_485_000,
      aisInterest: 72_000,
    });
    const ctx = ctxFor(input);
    const deltas = computeAisDeltas(input);
    expect(deltas).toHaveLength(2);

    const a143 = assessNotices(input, ctx.comparison, ctx.noticeReport).find(a => a.notice.id === 'SEC-143-1-A');
    expect(a143).toBeDefined();
    expect(a143?.draft).toContain('₹24,85,000');
    expect(a143?.draft).toContain('₹24,00,000');
    expect(a143?.draft).toContain('₹85,000');
    expect(a143?.draft).toContain('₹72,000');
    expect(a143?.draft).toContain('₹65,000');
    expect(a143?.draft).toContain('₹7,000');
    expect(a143?.draft).toContain('ABCDE1234F');
    expect(a143?.draft).toContain('Vivek Viswanathan');

    const ais = NOTICE_CATALOG.find(n => n.id === 'AIS-TIS-FEEDBACK');
    const aisDraft = ais?.draftReply(ctx);
    expect(aisDraft).toContain('₹24,85,000');
    expect(aisDraft).toContain('₹85,000');
  });

  it('quotes the tax-audit turnover figure in the 139(9) draft', () => {
    const ctx = ctxFor(
      baseInput({ businessMode: 'regular_books', businessTurnover: 20_000_000, businessNetProfit: 1_000_000, cashReceiptsPercent: 50 })
    );
    const notice = NOTICE_CATALOG.find(n => n.id === 'SEC-139-9');
    expect(notice?.draftReply(ctx)).toContain('₹2,00,00,000');
  });

  it('every catalog draft carries the response-window deadline and the honest disclaimer', () => {
    const ctx = ctxFor(baseInput());
    for (const notice of NOTICE_CATALOG) {
      const draft = notice.draftReply(ctx);
      expect(draft).toContain('Response window (statutory):');
      expect(draft).toContain(notice.deadlineRule);
      expect(draft).toMatch(/day|due date/i);
      expect(draft).toContain('the final reply is your responsibility');
      expect(notice.deadlineRule).toMatch(/\d+ days|No statutory deadline/);
    }
  });

  it('manual picker catalog covers all five workflows and drafts render on clean data', () => {
    expect(NOTICE_CATALOG.map(n => n.id)).toEqual([
      'SEC-143-1-A',
      'SEC-139-9',
      'SEC-148',
      'SEC-131-133-6',
      'AIS-TIS-FEEDBACK',
    ]);
    const ctx = ctxFor(baseInput());
    for (const notice of NOTICE_CATALOG) {
      const draft = notice.draftReply(ctx);
      expect(draft.length).toBeGreaterThan(200);
      expect(notice.responseSteps.length).toBeGreaterThanOrEqual(5);
      expect(notice.documentsChecklist.length).toBeGreaterThanOrEqual(5);
    }
  });

  it('uses the 2025 Act label when the era toggle is set', () => {
    const ctx = ctxFor(baseInput({ era: 'TY_2026_27_ACT_2025' }));
    const notice = NOTICE_CATALOG.find(n => n.id === 'SEC-148');
    expect(notice?.draftReply(ctx)).toContain('Tax Year 2026-27 (Income-tax Act, 2025)');
  });
});

describe('Notice case log persistence', () => {
  function memStorage(): StorageLike & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => (data.has(k) ? (data.get(k) as string) : null),
      setItem: (k: string, v: string) => {
        data.set(k, v);
      },
    };
  }

  const sample: NoticeCaseEntry = {
    id: 'case-1',
    noticeId: 'SEC-143-1-A',
    section: 'Section 143(1)(a)',
    noticeName: 'Proposed Adjustment / Intimation (AIS–26AS Mismatch)',
    dateReceived: '2026-09-14',
    status: 'open',
    createdAt: '2026-09-15T10:00:00.000Z',
  };

  it('round-trips entries through storage', () => {
    const storage = memStorage();
    expect(loadNoticeCases(storage)).toEqual([]);
    saveNoticeCases(storage, [sample]);
    expect(loadNoticeCases(storage)).toEqual([sample]);

    const updated = [{ ...sample, status: 'replied' as const }];
    saveNoticeCases(storage, updated);
    expect(loadNoticeCases(storage)[0].status).toBe('replied');
  });

  it('uses a sibling key and never touches the main v2 case-state key', () => {
    const storage = memStorage();
    saveNoticeCases(storage, [sample]);
    expect(NOTICE_CASES_KEY).not.toBe(STORAGE_KEY);
    expect(storage.data.has(NOTICE_CASES_KEY)).toBe(true);
    expect(storage.data.has(STORAGE_KEY)).toBe(false);
  });

  it('returns an empty log on corrupted JSON and drops malformed entries', () => {
    const storage = memStorage();
    storage.setItem(NOTICE_CASES_KEY, '{not json');
    expect(loadNoticeCases(storage)).toEqual([]);

    storage.setItem(
      NOTICE_CASES_KEY,
      JSON.stringify([sample, { id: 42 }, { ...sample, status: 'bogus' }, null])
    );
    const loaded = loadNoticeCases(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('case-1');
  });
});

describe('Clean-report guardrail', () => {
  it('manual drafts still render without a live report finding (no throws, placeholders kept)', () => {
    const report = cleanReport();
    const ctx = ctxFor(baseInput());
    expect(report.findings).toHaveLength(0);
    for (const notice of NOTICE_CATALOG) {
      expect(notice.triggerCheck(ctx)).toBe(false);
      expect(notice.draftReply(ctx)).toContain('the final reply is your responsibility');
    }
  });
});
