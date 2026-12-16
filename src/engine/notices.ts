import type { TaxpayerInput } from '../rules/types';
import type { TaxComparisonResult } from './tax';
import type { NoticeRiskReport } from './validator';

export interface NoticeContext {
  input: TaxpayerInput;
  comparison: TaxComparisonResult;
  noticeReport: NoticeRiskReport;
}

export interface NoticeType {
  id: string;
  section: string;
  name: string;
  summary: string;
  /** Validator finding IDs whose presence supports inferring this notice workflow. */
  basisFindingIds: string[];
  likelihood: 'HIGH' | 'WATCH';
  triggerCheck(ctx: NoticeContext): boolean;
  deadlineRule: string;
  responseSteps: string[];
  documentsChecklist: string[];
  draftReply(ctx: NoticeContext): string;
}

export interface NoticeAssessment {
  notice: NoticeType;
  /** Finding IDs from the live NoticeRiskReport that fired this inference. */
  basisFindings: string[];
  draft: string;
}

export interface AisDelta {
  head: string;
  ais: number;
  declared: number;
  diff: number; // ais - declared
}

const inr = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Mirrors the thresholds in validator.ts so drafts quote the same numbers the validator flagged. */
export function computeAisDeltas(input: TaxpayerInput): AisDelta[] {
  const deltas: AisDelta[] = [];
  const push = (head: string, ais: number | undefined, declared: number, threshold: number): void => {
    if (ais !== undefined && Math.abs(ais - declared) > threshold) {
      deltas.push({ head, ais, declared, diff: ais - declared });
    }
  };
  push('Salary income', input.aisSalary, input.grossSalary, 1000);
  push('Interest income', input.aisInterest, input.otherSourcesInterest, 500);
  push('Dividend income', input.aisDividends, input.dividends, 500);
  push('Capital gains', input.aisCapitalGains, input.stcg111A + input.ltcg112A + input.otherCapitalGains, 1000);
  push('TDS credit', input.form26asTds, input.tdsTotal + input.vdaTds194S, 100);
  return deltas;
}

const hasFinding = (report: NoticeRiskReport, ...ids: string[]): boolean =>
  report.findings.some(f => ids.includes(f.id));

function ayLabel(input: TaxpayerInput): string {
  return input.era === 'TY_2026_27_ACT_2025'
    ? 'Tax Year 2026-27 (Income-tax Act, 2025)'
    : 'AY 2026-27 / FY 2025-26 (Income-tax Act, 1961)';
}

function assesseeLine(input: TaxpayerInput): string {
  const name = input.fullName?.trim() || '[Your full name as per PAN]';
  const pan = input.pan?.trim().toUpperCase() || '[PAN]';
  return `I, ${name} (PAN: ${pan}),`;
}

const DRAFT_DISCLAIMER = [
  '---',
  'Drafting aid generated locally by India Tax Intelligence (no data left this browser).',
  'This is a starting template, not legal advice: verify every figure and statement against',
  'your own records before submitting — the final reply is your responsibility. For',
  'high-stakes notices (148, scrutiny, penalty), have a Chartered Accountant review first.',
].join('\n');

function scaffold(
  input: TaxpayerInput,
  title: string,
  subject: string,
  deadlineRule: string,
  bodyParagraphs: string[],
  docs: string[]
): string {
  return [
    `DRAFT — ${title}`,
    `[Notice DIN / Letter No.: ____________ · Date of notice: ____________ · ${ayLabel(input)}]`,
    '',
    'To,',
    'The Assessing Officer / Centralized Processing Centre,',
    'Income Tax Department',
    '',
    `Subject: ${subject}`,
    '',
    'Dear Sir/Madam,',
    '',
    ...bodyParagraphs.flatMap(p => [p, '']),
    `Response window (statutory): ${deadlineRule}`,
    '',
    'Verification checklist — attach / keep ready:',
    ...docs.map(d => `  - ${d}`),
    '',
    'Yours faithfully,',
    `${input.fullName?.trim() || '[Your full name]'} · PAN ${input.pan?.trim().toUpperCase() || '[PAN]'}`,
    `Place: ____________ · Date: ____________`,
    '',
    DRAFT_DISCLAIMER,
  ].join('\n');
}

function deltaLines(input: TaxpayerInput): string[] {
  const deltas = computeAisDeltas(input);
  if (deltas.length === 0) {
    return [
      '1. [Head of income]: AIS/26AS shows ₹______; declared in return ₹______; difference ₹______.',
      '   Explanation: [state the reason with document reference].',
    ];
  }
  return deltas.flatMap((d, i) => [
    `${i + 1}. ${d.head}: AIS/26AS shows ${inr(d.ais)}; declared in return ${inr(d.declared)}; difference ${inr(Math.abs(d.diff))} (${d.diff > 0 ? 'AIS higher' : 'return higher'}).`,
    `   Explanation: [state the reason — e.g. exempt component already reduced, timing difference, duplicate or erroneous AIS entry — and name the supporting document].`,
  ]);
}

// ---------------------------------------------------------------------------
// 1. Section 143(1)(a) — Adjustment / Intimation (AIS & 26AS mismatch driven)
// ---------------------------------------------------------------------------

const SEC_143_1A: NoticeType = {
  id: 'SEC-143-1-A',
  section: 'Section 143(1)(a)',
  name: 'Proposed Adjustment / Intimation (AIS–26AS Mismatch)',
  summary:
    'CPC proposes to adjust your returned income because it does not tally with AIS/Form 26AS. You get a chance to respond before the adjustment is made.',
  basisFindingIds: ['CAT-B-AIS-MISMATCH'],
  likelihood: 'HIGH',
  triggerCheck: ctx => hasFinding(ctx.noticeReport, 'CAT-B-AIS-MISMATCH'),
  deadlineRule:
    'Respond within 30 days of the date of the intimation proposing the adjustment; if you do not, CPC makes the adjustment automatically and raises a demand (or reduces your refund).',
  responseSteps: [
    'Log in to incometax.gov.in → Pending Actions → e-Proceedings and download the intimation to read the exact adjustment proposed.',
    'Compare each proposed adjustment line with your AIS, Form 26AS and the figures in your filed return (the reconciliation table below).',
    'For each line decide: AGREE (the AIS figure is right) or DISAGREE (your return is right, or the AIS entry itself is wrong).',
    'If AIS itself is wrong, first submit AIS feedback (Compliance Portal) and note the feedback reference in your response.',
    'If you agree with the adjustment, pay the differential tax or file a revised return before responding.',
    'Submit the line-by-line response on the portal within 30 days and save the acknowledgement.',
  ],
  documentsChecklist: [
    'Form 16 / Form 16A from every deductor',
    'Form 26AS (TRACES) for the full year',
    'AIS and TIS downloads from the compliance portal',
    'Bank statements evidencing interest actually credited',
    'Broker / CAMS capital-gains statements',
    'Challans for any self-assessment tax paid',
  ],
  draftReply(ctx) {
    return scaffold(
      ctx.input,
      'Response to Proposed Adjustment u/s 143(1)(a)',
      `Response to proposed adjustment u/s 143(1)(a) — ${ayLabel(ctx.input)}`,
      this.deadlineRule,
      [
        `${assesseeLine(ctx.input)} respectfully submit my response to the proposed adjustment under Section 143(1)(a) of the Income-tax Act.`,
        'Mismatch-wise reconciliation based on my records:',
        ...deltaLines(ctx.input),
        'I request that the adjustment be processed only after considering the above reconciliation and the enclosed documents. Where the AIS entry itself is incorrect, AIS feedback has been submitted on the compliance portal and the reference is quoted above.',
      ],
      this.documentsChecklist
    );
  },
};

// ---------------------------------------------------------------------------
// 2. Section 139(9) — Defective Return
// ---------------------------------------------------------------------------

const SEC_139_9: NoticeType = {
  id: 'SEC-139-9',
  section: 'Section 139(9)',
  name: 'Defective Return Intimation',
  summary:
    'The Department considers your return defective (missing audit report, missing mandatory form, incomplete schedules). Fix the defect within 15 days or the return is treated as never filed.',
  basisFindingIds: ['CAT-B-TAX-AUDIT', 'CAT-D-FORM-10IEA', 'CAT-D-FORM-67'],
  likelihood: 'HIGH',
  triggerCheck: ctx =>
    hasFinding(ctx.noticeReport, 'CAT-B-TAX-AUDIT', 'CAT-D-FORM-10IEA', 'CAT-D-FORM-67') ||
    Boolean(ctx.input.hasLateOrDefectiveHistory),
  deadlineRule:
    'Rectify the defect within 15 days of the intimation u/s 139(9) (the AO may extend the time if you apply before the 15 days lapse); otherwise the return is treated as invalid — as if never filed.',
  responseSteps: [
    'Open the intimation on the e-Filing portal (e-Proceedings) and note the exact defect code(s) cited.',
    'Map each defect to the cure: upload the pending tax-audit report (Form 3CA/3CB-3CD), file the missing form (10-IEA / 67), or complete the flagged schedule.',
    'Cure the defect first — most 139(9) responses fail because the reply is filed without actually fixing the underlying gap.',
    'File the response u/s 139(9) on the portal within 15 days, describing the cure and attaching proof (audit report acknowledgement, form acknowledgement number).',
    'If 15 days is not enough, apply for an extension in writing to the jurisdictional AO before the period expires.',
    'Track the case until the portal shows the defect as resolved; a defective-return flag left open invalidates the return.',
  ],
  documentsChecklist: [
    'Copy of the 139(9) intimation with defect codes',
    'Form 3CA/3CB-3CD acknowledgement (if audit was the defect)',
    'Form 10-IEA / Form 67 acknowledgement (if a form was missing)',
    'Revised computation of total income after the cure',
    'Proof of any additional tax + 234A/234B/234C interest paid',
  ],
  draftReply(ctx) {
    const defectLines: string[] = [];
    if (hasFinding(ctx.noticeReport, 'CAT-B-TAX-AUDIT')) {
      defectLines.push(
        `- Return filed without the mandatory tax-audit report: business + F&O turnover of ${inr(ctx.comparison.totalBusinessAndFoTurnover)} crosses the audit threshold; Form 3CA/3CB-3CD has since been uploaded (ack no. ____________).`
      );
    }
    if (hasFinding(ctx.noticeReport, 'CAT-D-FORM-10IEA')) {
      defectLines.push(
        '- Old-regime claim by a business/profession filer without Form 10-IEA: the form has since been filed (ack no. ____________ dated ______).'
      );
    }
    if (hasFinding(ctx.noticeReport, 'CAT-D-FORM-67')) {
      defectLines.push(
        `- Foreign tax credit of ${inr(ctx.input.foreignTaxPaid)} claimed without Form 67: the form has since been submitted on the portal (ack no. ____________).`
      );
    }
    if (defectLines.length === 0) {
      defectLines.push('- [Describe the defect cited in the intimation and how it has been cured.]');
    }
    return scaffold(
      ctx.input,
      'Response to Intimation u/s 139(9) (Defective Return)',
      `Response to defective-return intimation u/s 139(9) — ${ayLabel(ctx.input)}`,
      this.deadlineRule,
      [
        `${assesseeLine(ctx.input)} respectfully submit my response to the intimation under Section 139(9) treating my return as defective.`,
        'The defect(s) cited have been rectified as follows:',
        ...defectLines,
        'A revised computation giving effect to the above is enclosed. I request that the return be treated as valid and processed accordingly.',
      ],
      this.documentsChecklist
    );
  },
};

// ---------------------------------------------------------------------------
// 3. Section 148 — Income Escaping Assessment
// ---------------------------------------------------------------------------

const SEC_148: NoticeType = {
  id: 'SEC-148',
  section: 'Section 148',
  name: 'Income Escaping Assessment (Reassessment Notice)',
  summary:
    'The AO has information (AIS/SFT/high-value transactions or undisclosed assets) suggesting income has escaped assessment. This is a high-stakes notice — get CA help before responding.',
  basisFindingIds: ['CAT-B-AIS-MISMATCH', 'CAT-B-CRYPTO-FA-DUAL'],
  likelihood: 'WATCH',
  triggerCheck: ctx =>
    Boolean(ctx.input.highValueTxnFlag) ||
    hasFinding(ctx.noticeReport, 'CAT-B-CRYPTO-FA-DUAL') ||
    computeAisDeltas(ctx.input).some(d => d.diff > 0),
  deadlineRule:
    'File the return (or your reply) within the period stated in the notice — usually up to 30 days from the date of service. You may first ask for a copy of the reasons recorded for reopening.',
  responseSteps: [
    'Do not ignore this notice — non-response lets the AO complete a best-judgment assessment u/s 144 with additions and penalty.',
    'Engage a Chartered Accountant before drafting anything; 148 proceedings are technical (sanction, limitation period, reasons recorded).',
    'Write to the AO requesting the reasons recorded for issuing the notice and the information (AIS/SFT) relied upon.',
    'If the income was already declared, prepare a reply mapping each suspected item to the schedule/entry where it was disclosed.',
    'If income genuinely escaped, file a return in response to the notice within the stated time and pay the tax with interest u/s 234A/234B/234C.',
    'Keep proof of service dates and every acknowledgement — limitation disputes are won on dates.',
  ],
  documentsChecklist: [
    'Copy of the 148 notice and proof of the date it was served',
    'Acknowledged returns for the relevant year and surrounding years',
    'AIS / SFT / 26AS for the relevant year',
    'Bank statements and transaction proofs for every flagged high-value entry',
    'Computation showing the flagged income was (or was not) already offered to tax',
  ],
  draftReply(ctx) {
    const understatements = computeAisDeltas(ctx.input).filter(d => d.diff > 0);
    const basisLines =
      understatements.length > 0
        ? understatements.map(
            (d, i) =>
              `${i + 1}. ${d.head}: information with the Department indicates ${inr(d.ais)}; my return declared ${inr(d.declared)}; difference ${inr(d.diff)}. [Explain: already disclosed under another head / exempt / error in the information.]`
          )
        : [
            '1. [Item flagged in the reasons recorded]: [explain where it was disclosed in the return, or why it is not taxable].',
          ];
    return scaffold(
      ctx.input,
      'Reply to Notice u/s 148 (Income Escaping Assessment)',
      `Reply to notice u/s 148 — ${ayLabel(ctx.input)} — request for reasons recorded and preliminary reply`,
      this.deadlineRule,
      [
        `${assesseeLine(ctx.input)} acknowledge receipt of the notice under Section 148 of the Income-tax Act.`,
        'Before filing my detailed response, I request a copy of the reasons recorded for reopening the assessment and the information relied upon, as is my right.',
        'Preliminary reconciliation of the suspected income with my filed return:',
        ...basisLines,
        'I reserve the right to file a detailed objection/reply (including on limitation and sanction) after receiving the reasons recorded. This reply is without prejudice.',
      ],
      this.documentsChecklist
    );
  },
};

// ---------------------------------------------------------------------------
// 4. Section 131 / 133(6) — Information Calls & Summons
// ---------------------------------------------------------------------------

const SEC_131_1336: NoticeType = {
  id: 'SEC-131-133-6',
  section: 'Section 131 / 133(6)',
  name: 'Information Call / Summons',
  summary:
    'The AO is calling for specific information, accounts or documents (often after SFT reports or foreign-asset data). Reply point-wise, on time, with an enclosure index.',
  basisFindingIds: ['CAT-B-CRYPTO-FA-DUAL'],
  likelihood: 'WATCH',
  triggerCheck: ctx => Boolean(ctx.input.highValueTxnFlag) || hasFinding(ctx.noticeReport, 'CAT-B-CRYPTO-FA-DUAL'),
  deadlineRule:
    'Comply by the date and time stated in the notice/summons (typically 10-15 days); if you need more time, write to the issuing officer requesting an extension before that date.',
  responseSteps: [
    'Read the notice line by line and list out every distinct requisition — the reply must answer each one.',
    'Gather the documents/information per requisition; number them as Annexure 1, 2, 3…',
    'Draft a point-wise reply: requisition quoted first, then your answer, then the annexure reference.',
    'Never guess or volunteer information not asked for; stick to the requisitions.',
    'Submit on the portal (e-Proceedings) or by registered post before the due date; keep the acknowledgement.',
    'If a personal appearance u/s 131 is scheduled and you cannot attend, seek an adjournment in writing in advance.',
  ],
  documentsChecklist: [
    'Copy of the 131/133(6) notice',
    'Bank statements for the period called',
    'Books of account / ledgers for the requisitions raised',
    'Transaction-wise proofs for each flagged entry (property, card, remittance, crypto)',
    'An indexed annexure list matching the reply paragraph numbers',
  ],
  draftReply(ctx) {
    const input = ctx.input;
    const flagged: string[] = [];
    if (input.highValueTxnFlag) {
      flagged.push(
        '- High-value transaction(s) reported under SFT: [describe each transaction, its source of funds, and where it is reflected in the return / books].'
      );
    }
    if (input.usesForeignCryptoExchange) {
      flagged.push(
        `- Virtual digital asset activity on a foreign exchange: net VDA gain of ${inr(input.vdaNetGain)} offered u/s 115BBH in Schedule VDA; the exchange account (peak/closing balance) is disclosed in Schedule FA of the return. TDS u/s 194S: ${inr(input.vdaTds194S)}.`
      );
    }
    if (flagged.length === 0) {
      flagged.push('- [Quote each requisition and answer it point-wise with an annexure reference.]');
    }
    return scaffold(
      ctx.input,
      'Point-wise Reply to Notice u/s 131 / 133(6)',
      `Point-wise reply to information called for u/s 131 / 133(6) — ${ayLabel(ctx.input)}`,
      this.deadlineRule,
      [
        `${assesseeLine(ctx.input)} submit the following point-wise reply to the information called for. Annexures are numbered against each answer.`,
        ...flagged,
        'All information called for and within my possession is furnished above. Should any further detail be required, I request that the same be specified and reasonable time be granted.',
      ],
      this.documentsChecklist
    );
  },
};

// ---------------------------------------------------------------------------
// 5. AIS / TIS Feedback — Compliance Portal (not a statutory notice)
// ---------------------------------------------------------------------------

const AIS_TIS_FEEDBACK: NoticeType = {
  id: 'AIS-TIS-FEEDBACK',
  section: 'AIS / TIS (Compliance Portal)',
  name: 'AIS Feedback Submission',
  summary:
    'Not a notice — the compliance-portal workflow to correct wrong AIS entries before they become a 143(1)(a) adjustment. The single most common real-world need.',
  basisFindingIds: ['CAT-B-AIS-MISMATCH'],
  likelihood: 'HIGH',
  triggerCheck: ctx => hasFinding(ctx.noticeReport, 'CAT-B-AIS-MISMATCH'),
  deadlineRule:
    'No statutory deadline — but submit feedback before filing or revising your return (and in any case before the due date) so CPC processing starts with corrected AIS data.',
  responseSteps: [
    'Log in to incometax.gov.in → Services → Annual Information Statement (AIS).',
    'Open the AIS tab (not just TIS) — feedback can only be given information-wise in AIS.',
    'For each wrong entry, click the information, choose the right feedback option (e.g. "Information is not fully correct", "Information relates to other PAN/year", "Information is duplicate/included in other information").',
    'Paste the prepared feedback text (draft below) with the correct figure and the documentary basis.',
    'Submit and note the feedback acknowledgement; download the updated AIS after the source confirms.',
    'If the reporting source (bank/employer/broker) does not correct it, escalate to them in writing — CPC processes returns on AIS data.',
  ],
  documentsChecklist: [
    'Form 16 / 16A for salary and TDS entries',
    'Bank interest certificates / statements',
    'Broker & CAMS statements for securities entries',
    'Proof that an entry belongs to another PAN or another year (if claimed)',
    'Screenshot/acknowledgement of each feedback submitted',
  ],
  draftReply(ctx) {
    const deltas = computeAisDeltas(ctx.input);
    const blocks =
      deltas.length === 0
        ? [
            'Entry: [head of income]',
            'AIS shows: ₹______ · Per my records: ₹______',
            'Feedback option: [Information is not fully correct / relates to other PAN / duplicate]',
            'Feedback text: "[state the correct figure and the document that proves it]"',
          ]
        : deltas.flatMap(d => [
            `Entry: ${d.head}`,
            `AIS shows: ${inr(d.ais)} · Per my records (return/Form 16/26AS): ${inr(d.declared)} · Difference: ${inr(Math.abs(d.diff))}`,
            'Feedback option: Information is not fully correct',
            `Feedback text: "The ${d.head.toLowerCase()} shown in AIS is ${inr(d.ais)}, whereas the correct figure as per my records is ${inr(d.declared)} (difference ${inr(Math.abs(d.diff))}). [Reason + document, e.g. as per Form 16 issued by employer / bank interest certificate dated ____.]"`,
          ]);
    return [
      `DRAFT — AIS / TIS Feedback Texts (Compliance Portal)`,
      `[${ayLabel(ctx.input)} · ${assesseeLine(ctx.input).replace(/^I, /, '').replace(/,$/, '')}]`,
      '',
      'Portal path: incometax.gov.in → Services → Annual Information Statement → AIS tab → open each information → Submit Feedback.',
      '',
      ...blocks.flatMap(b => [b, '']),
      `Response window (statutory): ${this.deadlineRule}`,
      '',
      'Verification checklist — keep ready before submitting:',
      ...this.documentsChecklist.map(d => `  - ${d}`),
      '',
      DRAFT_DISCLAIMER,
    ].join('\n');
  },
};

export const NOTICE_CATALOG: NoticeType[] = [SEC_143_1A, SEC_139_9, SEC_148, SEC_131_1336, AIS_TIS_FEEDBACK];

/** Returns catalog entries whose trigger fires on the live notice-risk report, with drafts rendered. */
export function assessNotices(
  input: TaxpayerInput,
  comparison: TaxComparisonResult,
  noticeReport: NoticeRiskReport
): NoticeAssessment[] {
  const ctx: NoticeContext = { input, comparison, noticeReport };
  return NOTICE_CATALOG.filter(n => n.triggerCheck(ctx)).map(notice => ({
    notice,
    basisFindings: notice.basisFindingIds.filter(id => noticeReport.findings.some(f => f.id === id)),
    draft: notice.draftReply(ctx),
  }));
}
