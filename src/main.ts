import type { ITRForm, TaxEra, TaxpayerInput } from './rules/types';
import { TAX_RULES_REGISTRY, formatSectionRef } from './rules/registry';
import { DEFAULT_INPUT } from './rules/defaultInput';
import { compareTaxRegimes, type RegimeBreakdown, type TaxComparisonResult } from './engine/tax';
import { routeITRForm, type ITRRoutingDecision } from './engine/itrRouter';
import { runCBDTAndNoticeChecks, type NoticeRiskReport } from './engine/validator';
import { buildCAAdvisoryPack } from './engine/caAdvisor';
import { BUILDERS } from './engine/builders/registry';
import { assessNotices, NOTICE_CATALOG, type NoticeContext } from './engine/notices';
import {
  buildAdvanceTaxPlan,
  buildSnapshot,
  buildTdsTracker,
  optimizeHousing,
  simulateRegimeWhatIf,
  type WhatIfDeltas,
} from './engine/planning';
import { parseLocalFile, type ParsedImportResult } from './engine/parsers/localParser';
import {
  STORAGE_KEY,
  loadPersistedState,
  rollbackFilePatch,
  snapshotPatchValues,
  loadNoticeCases,
  saveNoticeCases,
  loadSnapshots,
  saveSnapshots,
  type NoticeCaseEntry,
  type TaxSnapshot,
} from './state/persistence';

const SAMPLE_COMPLEX: TaxpayerInput = {
  ...DEFAULT_INPUT,
  fullName: 'Vivek Viswanathan',
  pan: 'ABCDE1234F',
  grossSalary: 2_400_000,
  otherSourcesInterest: 65_000,
  dividends: 18_000,
  stcg111A: 90_000,
  ltcg112A: 240_000,
  vdaNetGain: 120_000,
  vdaLoss: 35_000,
  vdaTds194S: 1_200,
  usesForeignCryptoExchange: true,
  hasForeignAssetsOrIncome: true,
  hraExemption: 240_000,
  sec80C_123: 150_000,
  sec80D_126_self: 25_000,
  sec80D_126_parents: 50_000,
  parentsSeniorCitizen: true,
  sec80CCD1B_npsSelf: 50_000,
  tdsTotal: 340_000,
  advanceTaxPaid: 25_000,
  annualRentPaid: 360_000,
  hraMetroCity: true,
  aisSalary: 2_485_000,
  aisInterest: 72_000,
};

const BLANK_INPUT: TaxpayerInput = {
  ...DEFAULT_INPUT,
  fullName: '',
  pan: '',
  grossSalary: 0,
  otherSourcesInterest: 0,
  dividends: 0,
  tdsTotal: 0,
};

const STATE_CODES: ReadonlyArray<[string, string]> = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'],
  ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'],
  ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'],
  ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'],
  ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'],
  ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'],
  ['25', 'Daman & Diu'], ['26', 'Dadra & Nagar Haveli'], ['27', 'Maharashtra'], ['28', 'Andhra Pradesh'],
  ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'],
  ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman & Nicobar'], ['36', 'Telangana'],
  ['37', 'Andhra Pradesh (New)'], ['99', 'Foreign Country'],
];

const ITR_SCHEMA_FILES: Partial<Record<ITRForm, string>> = {
  'ITR-1': 'ITR-1_2026_Main_V1.1.json',
  'ITR-2': 'ITR-2_2026_Main_V1.2.json',
  'ITR-3': 'ITR-3_2026_Main_V1.1.json',
  'ITR-4': 'ITR-4_2026_Main_V1.1.json',
  'ITR-5': 'ITR-5_2026_Main_V1.1.json',
  'ITR-6': 'ITR-6_2026_Main_V1.0.json',
  'ITR-7': 'ITR-7_2026_Main_V0.1.json',
};

const inr = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`;
const shortInr = (n: number): string => {
  const abs = Math.abs(n);
  if (!abs) return '';
  const sign = n < 0 ? '−' : '';
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(2).replace(/\.00$/, '')} Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} L`;
  return `${sign}${inr(abs)}`;
};
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));

let state: TaxpayerInput = loadPersistedState(localStorage);
let noticeCases: NoticeCaseEntry[] = loadNoticeCases(localStorage);
let manualNoticeId: string = NOTICE_CATALOG[0].id;
let caseAddDate: string = new Date().toISOString().slice(0, 10);
let snapshots: TaxSnapshot[] = loadSnapshots(localStorage);
const whatIf: WhatIfDeltas = { extra80C: 0, extraNpsSelf: 0, annualRentPaid: 0, homeLoanInterest: 0 };

let activeTab: 'upload' | 'verdict' | 'export' | 'tools' = 'upload';
let toolsSubTab: 'whatif' | 'advance' | 'housing' | 'tds' | 'notices' = 'whatif';
const pickedSources = new Set<string>(['salary']);

const FORM_SHORT_REASON: Record<ITRForm, string> = {
  'ITR-1': 'Salary & bank interest',
  'ITR-2': 'Stocks, crypto, foreign or HUF',
  'ITR-3': 'F&O or full business books',
  'ITR-4': 'Freelance / small business',
  'ITR-5': 'Partnership Firm / LLP',
  'ITR-6': 'Company',
  'ITR-7': 'Trust / Society / NGO',
};

function openDrawer(id: string): void {
  const el = document.getElementById(id) as HTMLDetailsElement | null;
  if (el) el.open = true;
}

function syncPickerUI(routing: ITRRoutingDecision): void {
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';

  document.querySelectorAll<HTMLButtonElement>('[data-pick-type]').forEach(btn => {
    btn.classList.toggle('is-selected', btn.dataset.pickType === state.taxpayerType);
  });

  const srcWrap = document.getElementById('income-source-pills');
  if (srcWrap) srcWrap.hidden = isEntity;

  const activeStocks = pickedSources.has('stocks') || state.stcg111A > 0 || state.ltcg112A > 0 || state.otherCapitalGains > 0;
  const activeCrypto =
    pickedSources.has('crypto') ||
    state.vdaNetGain > 0 ||
    state.vdaLoss > 0 ||
    state.usesForeignCryptoExchange ||
    state.hasForeignAssetsOrIncome;
  const activeFreelance = state.businessMode === 'presumptive_44ad' || state.businessMode === 'presumptive_44ada';
  const activeFno = state.businessMode === 'regular_books' || state.foTurnover > 0 || state.foNetProfit !== 0;
  const activeHousing =
    pickedSources.has('housing') ||
    state.housePropertyCount > 0 ||
    state.netHousePropertyIncome !== 0 ||
    (state.annualRentPaid || 0) > 0 ||
    (state.homeLoanInterest || 0) > 0;

  const map: Record<string, boolean> = {
    salary: pickedSources.has('salary') || state.grossSalary > 0 || state.otherSourcesInterest > 0,
    stocks: activeStocks,
    crypto: activeCrypto,
    freelance: activeFreelance,
    fno: activeFno,
    housing: activeHousing,
  };
  document.querySelectorAll<HTMLButtonElement>('[data-pick-source]').forEach(btn => {
    const key = btn.dataset.pickSource || '';
    btn.classList.toggle('is-selected', Boolean(map[key]));
  });

  const reasonEl = document.getElementById('picker-reason');
  if (reasonEl) {
    const plainReason = routing.reasons[0] || FORM_SHORT_REASON[routing.form];
    reasonEl.innerHTML = `<strong>Auto-selected ${esc(routing.form)}</strong> — ${esc(plainReason)}`;
  }
}

interface IngestedFileRecord {
  result: ParsedImportResult;
  previousValues: Record<string, unknown>;
}
let uploadedFiles: IngestedFileRecord[] = [];
let pendingPasswordFile: File | null = null;
let undoResetBackup: { state: TaxpayerInput; files: IngestedFileRecord[] } | null = null;
let toastTimer: number | null = null;

const form = document.getElementById('tax-form') as HTMLFormElement;
const eraSelect = document.getElementById('era-select') as HTMLSelectElement;
const liveStatus = document.getElementById('live-status') as HTMLElement;
const verdictBanner = document.getElementById('verdict-banner') as HTMLElement;
const mobileDock = document.getElementById('mobile-dock') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const defaultNotice = document.getElementById('default-notice') as HTMLElement | null;
const importLog = document.getElementById('import-log') as HTMLElement;
const parseProgress = document.getElementById('parse-progress') as HTMLElement;
const passwordBox = document.getElementById('pdf-password-box') as HTMLElement;
const passwordLabel = document.getElementById('pdf-password-label') as HTMLElement;
const passwordInput = document.getElementById('pdf-password-input') as HTMLInputElement;
const fileReviewDrawer = document.getElementById('file-review-drawer') as HTMLElement;
const checksBadge = document.getElementById('tab-checks-badge') as HTMLElement | null;

const addrStateSelect = document.getElementById('addr-state-select') as HTMLSelectElement | null;
if (addrStateSelect) {
  for (const [code, name] of STATE_CODES) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = `${name} (${code})`;
    addrStateSelect.appendChild(opt);
  }
}

function announce(msg: string): void {
  liveStatus.textContent = msg;
}

function showToast(message: string, actionLabel?: string, onAction?: () => void): void {
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastEl.hidden = false;
  toastEl.innerHTML = `
    <span>${esc(message)}</span>
    ${actionLabel ? `<button type="button" id="toast-action-btn" class="btn">${esc(actionLabel)}</button>` : ''}
  `;
  if (actionLabel && onAction) {
    document.getElementById('toast-action-btn')?.addEventListener('click', () => {
      onAction();
      toastEl.hidden = true;
    });
  }
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
    undoResetBackup = null;
  }, 6000);
}

function saveState(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

function setPath(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    let next = cur[key];
    if (next === null || typeof next !== 'object') {
      next = /^\d+$/.test(keys[i + 1]) ? [] : {};
      cur[key] = next;
    }
    cur = next as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
}

function syncFormFromState(): void {
  eraSelect.value = state.era;
  for (const el of Array.from(form.elements)) {
    const input = el as HTMLInputElement | HTMLSelectElement;
    if (!input.name) continue;
    const val = getPath(state, input.name);
    if (input instanceof HTMLInputElement && input.type === 'checkbox') {
      input.checked = Boolean(val);
    } else if (val === undefined || val === null) {
      input.value = '';
    } else {
      input.value = String(val);
    }
  }
}

function readStateFromForm(): void {
  const next = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
  next.era = eraSelect.value as TaxEra;
  for (const el of Array.from(form.elements)) {
    const input = el as HTMLInputElement | HTMLSelectElement;
    if (!input.name) continue;
    if ((input as HTMLElement).closest('[hidden]')) continue;
    if (input instanceof HTMLInputElement && input.type === 'checkbox') {
      setPath(next, input.name, input.checked);
    } else if (input instanceof HTMLInputElement && input.type === 'number') {
      if (input.value.trim() === '' && ['aisSalary', 'aisInterest', 'form26asTds'].includes(input.name)) {
        setPath(next, input.name, undefined);
      } else {
        setPath(next, input.name, Number(input.value) || 0);
      }
    } else {
      const v = input.value;
      setPath(next, input.name, input.name.includes('.') && v.trim() === '' ? undefined : v);
    }
  }
  state = next as unknown as TaxpayerInput;
  saveState();
}

function updateConditionalSections(): void {
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';
  const entityGroup = document.getElementById('entity-fields');
  if (entityGroup) entityGroup.hidden = !isEntity;
  const showBooks =
    state.businessMode === 'regular_books' || state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company';
  const booksGroup = document.getElementById('business-books-fields');
  if (booksGroup) booksGroup.hidden = !showBooks;
}

function updateInrHints(): void {
  document.querySelectorAll<HTMLElement>('[data-hint-for]').forEach(el => {
    const key = el.dataset.hintFor;
    if (!key) return;
    const raw = getPath(state, key);
    el.textContent = typeof raw === 'number' && raw !== 0 ? shortInr(raw) : '';
  });
}

function isUntouchedDefault(): boolean {
  return (
    uploadedFiles.length === 0 &&
    state.grossSalary === DEFAULT_INPUT.grossSalary &&
    state.otherSourcesInterest === DEFAULT_INPUT.otherSourcesInterest &&
    state.tdsTotal === DEFAULT_INPUT.tdsTotal &&
    state.stcg111A === 0 &&
    state.ltcg112A === 0 &&
    state.vdaNetGain === 0 &&
    !state.fullName
  );
}

function updateAccordionBadges(): void {
  const setMeta = (id: string, text: string, tone: '' | 'is-ok' | 'is-warn' = ''): void => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.className = `accordion-meta${tone ? ` ${tone}` : ''}`;
  };

  const typeLabel: Record<string, string> = {
    individual: 'Individual',
    huf: 'HUF',
    firm_llp: 'Firm / LLP',
    company: 'Company',
    trust_aop: 'Trust / NGO',
  };
  const resLabel: Record<string, string> = { ROR: 'India', RNOR: 'RNOR', NRI: 'NRI' };
  setMeta('meta-profile', `${typeLabel[state.taxpayerType] ?? 'Individual'} · ${resLabel[state.residency] ?? state.residency}`);

  const cgCount = [
    state.stcg111A > 0,
    state.ltcg112A > 0,
    state.otherCapitalGains > 0,
    state.vdaNetGain > 0,
    state.vdaLoss > 0,
    state.usesForeignCryptoExchange,
    state.hasForeignAssetsOrIncome,
    state.isDirectorInCompany,
    state.hasUnlistedShares,
  ].filter(Boolean).length;
  const needsFA = state.usesForeignCryptoExchange || state.hasForeignAssetsOrIncome;
  setMeta(
    'meta-cg',
    cgCount === 0 ? 'None' : needsFA ? `${cgCount} filled · Foreign assets` : `${cgCount} filled`,
    needsFA ? 'is-warn' : cgCount > 0 ? 'is-ok' : ''
  );

  const totalDed =
    (state.hraExemption || 0) +
    (state.sec80C_123 || 0) +
    (state.sec80D_126_self || 0) +
    (state.sec80D_126_parents || 0) +
    (state.sec80CCD1B_npsSelf || 0) +
    (state.sec80CCD2_employerNps || 0) +
    (state.sec80G_donations || 0);
  const aisDiff =
    (state.aisSalary !== undefined && Math.abs(state.aisSalary - state.grossSalary) > 1000) ||
    (state.aisInterest !== undefined && Math.abs(state.aisInterest - state.otherSourcesInterest) > 500);
  setMeta(
    'meta-deductions',
    aisDiff ? `${shortInr(totalDed) || '₹0'} · AIS mismatch` : totalDed > 0 ? shortInr(totalDed) : '₹0',
    aisDiff ? 'is-warn' : totalDed > 0 ? 'is-ok' : ''
  );

  const bizActive = state.businessMode !== 'none' || state.businessTurnover > 0 || state.foTurnover > 0;
  setMeta('meta-business', bizActive ? 'Added' : 'None', bizActive ? 'is-ok' : '');

  const housingActive =
    (state.housePropertyCount || 0) > 0 ||
    (state.netHousePropertyIncome || 0) !== 0 ||
    (state.annualRentPaid || 0) > 0 ||
    (state.homeLoanInterest || 0) > 0 ||
    (state.advanceTaxPaid || 0) > 0;
  setMeta('meta-housing', housingActive ? 'Added' : 'Optional', housingActive ? 'is-ok' : '');

  const addr = state.addressProfile;
  const hasBank = Boolean(addr?.bankAccounts?.[0]?.ifsc && addr?.bankAccounts?.[0]?.accountNumber);
  const hasAddr = Boolean(addr?.city && addr?.pincode);
  setMeta(
    'meta-address',
    hasBank && hasAddr ? 'Ready to file' : 'Needed to file',
    hasBank && hasAddr ? 'is-ok' : 'is-warn'
  );
}

interface RenderedDraft {
  noticeId: string;
  fileSlug: string;
  name: string;
  text: string;
}

function whatIfSummaryHtml(comp: TaxComparisonResult): string {
  const res = simulateRegimeWhatIf(state, whatIf);
  const deltasEntered =
    (whatIf.extra80C ?? 0) > 0 ||
    (whatIf.extraNpsSelf ?? 0) > 0 ||
    (whatIf.annualRentPaid ?? 0) > 0 ||
    (whatIf.homeLoanInterest ?? 0) > 0;
  if (!deltasEntered) {
    return '<div class="empty-hint">Move any slider above to test how extra tax-saving investments, rent, or home-loan interest affect your tax.</div>';
  }
  return `
    <div class="table-wrap"><table>
      <thead><tr><th>Scenario</th><th class="num">Old Rules</th><th class="num">New Rules</th><th>Better</th></tr></thead>
      <tbody>
        <tr><td>Current</td><td class="num">${inr(res.baseline.old.totalTaxPayable)}</td><td class="num">${inr(res.baseline.new.totalTaxPayable)}</td><td>${res.baseline.recommended === 'new' ? 'New' : 'Old'}</td></tr>
        <tr><td><strong>With changes</strong></td><td class="num"><strong>${inr(res.scenario.old.totalTaxPayable)}</strong></td><td class="num"><strong>${inr(res.scenario.new.totalTaxPayable)}</strong></td><td><strong>${res.scenario.recommended === 'new' ? 'New' : 'Old'}</strong>${res.changedRecommendation ? ' <span class="badge badge-warn">switched</span>' : ''}</td></tr>
      </tbody>
    </table></div>
    <p class="action-how" style="margin-top:10px;">${esc(res.summary)}</p>`;
}

function renderToolsPanel(comp: TaxComparisonResult, risk: NoticeRiskReport, routing: ITRRoutingDecision): void {
  const panel = document.getElementById('panel-tools') as HTMLElement;
  const plan = buildAdvanceTaxPlan(state, comp);
  const tds = buildTdsTracker(state, comp);
  const housing = optimizeHousing(state, comp);
  const rec = comp[comp.recommended];
  const ctx: NoticeContext = { input: state, comparison: comp, noticeReport: risk };
  const assessments = assessNotices(state, comp, risk);
  const drafts: RenderedDraft[] = [];

  const max80C = Math.max(0, 150_000 - Math.min(150_000, state.sec80C_123 || 0));
  const maxNps = Math.max(0, 50_000 - Math.min(50_000, state.sec80CCD1B_npsSelf || 0));

  const subtabsHtml = `
    <div class="subtabs" role="tablist" aria-label="Extra tools">
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'whatif'}" class="subtab ${toolsSubTab === 'whatif' ? 'is-active' : ''}" data-tool-sub="whatif">What-If</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'advance'}" class="subtab ${toolsSubTab === 'advance' ? 'is-active' : ''}" data-tool-sub="advance">Advance Tax</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'housing'}" class="subtab ${toolsSubTab === 'housing' ? 'is-active' : ''}" data-tool-sub="housing">Rent vs Loan</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'tds'}" class="subtab ${toolsSubTab === 'tds' ? 'is-active' : ''}" data-tool-sub="tds">TDS &amp; Snapshots</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'notices'}" class="subtab ${toolsSubTab === 'notices' ? 'is-active' : ''}" data-tool-sub="notices">Notices &amp; Rules${assessments.length > 0 ? ` (${assessments.length})` : ''}</button>
    </div>`;

  let bodyHtml = '';

  if (toolsSubTab === 'whatif') {
    bodyHtml = `
      <div class="card">
        <h2>Test "What-If" Tax Savings</h2>
        <p class="subtitle">Slide to see if investing more or paying rent would lower your tax — your saved numbers won't change.</p>
        <div class="whatif-grid">
          <div class="whatif-item">
            <div class="whatif-head"><span>Extra 80C (PPF/ELSS · room ${inr(max80C)})</span><span class="whatif-val" id="wf-80c-val">${inr(whatIf.extra80C ?? 0)}</span></div>
            <input type="range" id="wf-80c" aria-label="Extra 80C" min="0" max="${max80C}" step="500" value="${whatIf.extra80C ?? 0}" ${max80C === 0 ? 'disabled' : ''} />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Extra NPS (room ${inr(maxNps)})</span><span class="whatif-val" id="wf-nps-val">${inr(whatIf.extraNpsSelf ?? 0)}</span></div>
            <input type="range" id="wf-nps" aria-label="Extra NPS" min="0" max="${maxNps}" step="500" value="${whatIf.extraNpsSelf ?? 0}" ${maxNps === 0 ? 'disabled' : ''} />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Yearly rent paid (HRA)</span><span class="whatif-val" id="wf-rent-val">${inr(whatIf.annualRentPaid ?? 0)}</span></div>
            <input type="range" id="wf-rent" aria-label="Yearly rent paid" min="0" max="600000" step="5000" value="${whatIf.annualRentPaid ?? 0}" />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Home-loan interest</span><span class="whatif-val" id="wf-loan-val">${inr(whatIf.homeLoanInterest ?? 0)}</span></div>
            <input type="range" id="wf-loan" aria-label="Home-loan interest" min="0" max="200000" step="5000" value="${whatIf.homeLoanInterest ?? 0}" />
          </div>
        </div>
        <div id="wf-result">${whatIfSummaryHtml(comp)}</div>
      </div>`;
  } else if (toolsSubTab === 'advance') {
    const installmentRows = plan.installments
      .map(
        q => `<tr>
          <td><strong>${q.quarter}</strong><br/><small class="notice-meta">${q.dueDate}</small></td>
          <td class="num">${Math.round(q.cumulativeRate * 100)}%</td>
          <td class="num">${inr(q.expectedCumulative)}</td>
          <td class="num">${inr(q.paidCumulative)}</td>
          <td class="num">${q.shortfall > 0 ? `<span class="badge badge-warn">${inr(q.shortfall)}</span>` : '—'}</td>
          <td class="num">${q.interest234C > 0 ? inr(q.interest234C) : '—'}</td>
        </tr>`
      )
      .join('');
    bodyHtml = `
      <div class="card">
        <h2>Advance Tax &amp; Late-Payment Interest</h2>
        <p class="subtitle">
          If your tax after TDS is over ₹10,000, the government expects quarterly payments.
          Your base: <strong>${inr(plan.assessedTax)}</strong> − TDS ${inr(plan.tdsCredits)} = <strong>${inr(plan.netLiability)}</strong>.
          ${plan.advanceTaxApplicable ? '' : ' Since this is under ₹10,000, advance tax does not apply to you.'}
        </p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Quarter</th><th class="num">%</th><th class="num">Due</th><th class="num">Paid</th><th class="num">Short</th><th class="num">Interest</th></tr></thead>
            <tbody>
              ${installmentRows}
              <tr><td><strong>Total</strong></td><td></td><td class="num"><strong>${inr(plan.totalExpected)}</strong></td><td class="num"><strong>${inr(plan.totalPaid)}</strong></td><td class="num"><strong>${inr(plan.totalShortfall)}</strong></td><td class="num"><strong>${inr(plan.interest234C)}</strong></td></tr>
            </tbody>
          </table>
        </div>
        <p class="action-how" style="margin-top:12px;">
          Extra interest (Sec 234B): ${plan.shortfall234B > 0 ? `<strong>${inr(plan.interest234B)}</strong>` : '<strong>₹0</strong>'} ·
          Quarterly interest (Sec 234C): <strong>${inr(plan.interest234C)}</strong>
        </p>
      </div>`;
  } else if (toolsSubTab === 'housing') {
    const housingRows = housing.scenarios
      .map(
        s => `<tr class="${s.id === housing.bestScenarioId ? 'is-winner' : ''}">
          <td><strong>${esc(s.label)}</strong>${s.id === housing.bestScenarioId ? ' <span class="badge badge-ok">Best</span>' : ''}</td>
          <td class="num">${inr(s.totalTaxableIncome)}</td>
          <td class="num"><strong>${inr(s.totalTaxPayable)}</strong></td>
          <td><small>${esc(s.note)}</small></td>
        </tr>`
      )
      .join('');
    bodyHtml = `
      <div class="card">
        <h2>Rent (HRA) vs. Home Loan</h2>
        <p class="subtitle">
          Estimated HRA benefit: <strong>${inr(housing.computedHraExemption)}</strong> · Home-loan interest cap: <strong>${inr(housing.cappedLoanInterest)}</strong>.
        </p>
        ${
          housing.applicable
            ? `<div class="table-wrap">
          <table>
            <thead><tr><th>Option</th><th class="num">Taxable</th><th class="num">Tax</th><th>Note</th></tr></thead>
            <tbody>${housingRows}</tbody>
          </table>
        </div>
        <p class="action-how" style="margin-top:12px;">${esc(housing.recommendation)}</p>`
            : `<div class="empty-hint">${esc(housing.recommendation)}</div>`
        }
      </div>`;
  } else if (toolsSubTab === 'tds') {
    const tdsRows = tds.buckets
      .map(
        b => `<tr>
          <td><strong>${esc(b.label)}</strong><br/><small class="notice-meta">Sec ${esc(b.section)}</small></td>
          <td class="num">${b.expected > 0 ? inr(b.expected) : '—'}</td>
          <td class="num">${b.actual === null ? '<small class="notice-meta">in total TDS</small>' : inr(b.actual)}</td>
        </tr>`
      )
      .join('');
    const snapshotRows =
      snapshots.length === 0
        ? '<tr><td colspan="6">No saved snapshots yet.</td></tr>'
        : snapshots
            .map(
              s => `<tr>
                <td><strong>${esc(s.label)}</strong><br/><small class="notice-meta">${esc(s.savedAt.slice(0, 10))} · ${esc(s.ay)}</small></td>
                <td>${esc(s.form)}</td>
                <td>${s.regime === 'new' ? 'New' : 'Old'}</td>
                <td class="num">${inr(s.totalTaxableIncome)}</td>
                <td class="num"><strong>${inr(s.totalTaxPayable)}</strong></td>
                <td><button type="button" class="btn btn-ghost btn-sm" data-snap-remove="${esc(s.id)}">Remove</button></td>
              </tr>`
            )
            .join('');
    bodyHtml = `
      <div class="card">
        <h2>Tax Already Cut (TDS) Check</h2>
        <p class="subtitle">
          ${tds.shortfallRisk ? `<span class="badge badge-warn">You may owe ${inr(tds.shortfall)} more — pay before 31 March</span>` : '<span class="badge badge-ok">Your TDS looks enough</span>'}
        </p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Source</th><th class="num">Expected</th><th class="num">Recorded</th></tr></thead>
            <tbody>
              ${tdsRows}
              <tr><td><strong>Total</strong></td><td class="num"><strong>${inr(tds.expectedTotal)}</strong></td><td class="num"><strong>${inr(tds.actualTotal)}</strong></td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h2>Saved Snapshots <span class="notice-meta">(this browser only)</span></h2>
        <p class="subtitle">Save a copy of today's numbers to compare later.</p>
        <div class="case-add-row">
          <label>Name <input type="text" id="snap-label" maxlength="60" placeholder="e.g. Before adding NPS" /></label>
          <span></span>
          <button type="button" id="snap-save-btn" class="btn btn-primary">Save snapshot</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Saved</th><th>Form</th><th>Rules</th><th class="num">Taxable</th><th class="num">Tax</th><th></th></tr></thead>
            <tbody>${snapshotRows}</tbody>
          </table>
        </div>
      </div>`;
  } else {
    const stepsHtml = (steps: string[]): string =>
      `<ol class="notice-steps">${steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`;
    const docsHtml = (docs: string[]): string =>
      `<p class="action-how"><strong>Keep ready:</strong> ${docs.map(esc).join(' · ')}</p>`;
    const draftBlock = (idx: number): string => `
      <details class="draft-details">
        <summary>View &amp; copy draft reply</summary>
        <div class="draft-details-body">
          <pre class="prompt-box">${esc(drafts[idx].text)}</pre>
          <div class="btn-row" style="margin-top:10px;">
            <button type="button" class="btn btn-secondary btn-sm" data-copy-draft="${idx}">Copy draft</button>
            <button type="button" class="btn btn-secondary btn-sm" data-download-draft="${idx}">Download .txt</button>
            <button type="button" class="btn btn-ghost btn-sm" data-log-notice="${esc(drafts[idx].noticeId)}">Log notice</button>
          </div>
        </div>
      </details>`;

    const inferredHtml =
      assessments.length === 0
        ? '<div class="empty-hint"><span class="badge badge-ok">All clear</span><span>No tax notices are likely on your current numbers.</span></div>'
        : `<div class="action-list">${assessments
            .map(a => {
              const idx =
                drafts.push({
                  noticeId: a.notice.id,
                  fileSlug: a.notice.id.toLowerCase(),
                  name: a.notice.name,
                  text: a.draft,
                }) - 1;
              return `
          <div class="action-item">
            <div class="action-top">
              <span class="badge ${a.notice.likelihood === 'HIGH' ? 'badge-danger' : 'badge-warn'}">${a.notice.likelihood === 'HIGH' ? 'Likely' : 'Watch'}</span>
              <strong>${esc(a.notice.section)}</strong>
            </div>
            <h3>${esc(a.notice.name)}</h3>
            <p>${esc(a.notice.summary)}</p>
            <p class="notice-deadline"><strong>Deadline:</strong> ${esc(a.notice.deadlineRule)}</p>
            ${stepsHtml(a.notice.responseSteps)}
            ${docsHtml(a.notice.documentsChecklist)}
            ${draftBlock(idx)}
          </div>`;
            })
            .join('')}</div>`;

    const manual = NOTICE_CATALOG.find(n => n.id === manualNoticeId) ?? NOTICE_CATALOG[0];
    const manualIdx =
      drafts.push({
        noticeId: manual.id,
        fileSlug: manual.id.toLowerCase(),
        name: manual.name,
        text: manual.draftReply(ctx),
      }) - 1;

    const caseRows =
      noticeCases.length === 0
        ? '<tr><td colspan="4">No notices logged yet.</td></tr>'
        : noticeCases
            .map(c => {
              const statusOpts = (['open', 'replied', 'closed'] as const)
                .map(s => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`)
                .join('');
              return `<tr>
                <td><strong>${esc(c.section)}</strong><br/><small>${esc(c.noticeName)}</small></td>
                <td>${esc(c.dateReceived)}</td>
                <td><select data-case-status="${esc(c.id)}" aria-label="Status for ${esc(c.section)}">${statusOpts}</select></td>
                <td><button type="button" class="btn btn-ghost btn-sm" data-case-remove="${esc(c.id)}">Remove</button></td>
              </tr>`;
            })
            .join('');

    bodyHtml = `
      <div class="card">
        <h2>Tax Notices to Watch Out For</h2>
        <p class="subtitle">Draft replies are starting points only — double-check your own records, and consult a CA for serious notices (148, scrutiny).</p>
        ${inferredHtml}
      </div>

      <div class="card">
        <h2>Got a Notice from the Income Tax Dept?</h2>
        <p class="subtitle">Pick the notice section printed on your letter to get plain steps and a draft reply.</p>
        <div class="field-row">
          <label>Notice Type
            <select id="manual-notice-select">
              ${NOTICE_CATALOG.map(n => `<option value="${esc(n.id)}" ${n.id === manual.id ? 'selected' : ''}>${esc(n.section)} — ${esc(n.name)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="action-item" style="margin-top:10px;">
          <div class="action-top"><strong>${esc(manual.section)}</strong></div>
          <h3>${esc(manual.name)}</h3>
          <p>${esc(manual.summary)}</p>
          <p class="notice-deadline"><strong>Deadline:</strong> ${esc(manual.deadlineRule)}</p>
          ${stepsHtml(manual.responseSteps)}
          ${docsHtml(manual.documentsChecklist)}
          ${draftBlock(manualIdx)}
        </div>
      </div>

      <div class="card">
        <h2>Your Notice Log <span class="notice-meta">(saved in this browser)</span></h2>
        <div class="case-add-row">
          <label>Notice type
            <select id="case-add-select">
              ${NOTICE_CATALOG.map(n => `<option value="${esc(n.id)}">${esc(n.section)} — ${esc(n.name)}</option>`).join('')}
            </select>
          </label>
          <label>Date received
            <input type="date" id="case-add-date" value="${esc(caseAddDate)}" />
          </label>
          <button type="button" id="case-add-btn" class="btn btn-primary">Add to log</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Notice</th><th>Received</th><th>Status</th><th></th></tr></thead>
            <tbody>${caseRows}</tbody>
          </table>
        </div>
      </div>

      <details class="card accordion-card">
        <summary class="accordion-head">
          <span class="accordion-title">Tax Law Reference (1961 Act ↔ 2025 Act)</span>
          <span class="accordion-meta">${TAX_RULES_REGISTRY.length} rules</span>
        </summary>
        <div class="accordion-body">
          <div class="table-wrap">
            <table>
              <thead><tr><th>Rule</th><th>Section</th><th>Formula</th></tr></thead>
              <tbody>
                ${TAX_RULES_REGISTRY.map(
                  r => `<tr>
                    <td><strong>${esc(r.title)}</strong></td>
                    <td><small>${esc(formatSectionRef(r, state.era))}</small></td>
                    <td><code>${esc(r.calculation_formula)}</code></td>
                  </tr>`
                ).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </details>`;
  }

  panel.innerHTML = subtabsHtml + bodyHtml;

  panel.querySelectorAll<HTMLButtonElement>('[data-tool-sub]').forEach(btn => {
    btn.addEventListener('click', () => {
      toolsSubTab = (btn.dataset.toolSub as typeof toolsSubTab) || 'whatif';
      renderToolsPanel(comp, risk, routing);
    });
  });

  if (toolsSubTab === 'whatif') {
    const wireSlider = (id: string, key: keyof WhatIfDeltas, valId: string): void => {
      document.getElementById(id)?.addEventListener('input', e => {
        const v = Number((e.currentTarget as HTMLInputElement).value) || 0;
        whatIf[key] = v;
        const valEl = document.getElementById(valId);
        if (valEl) valEl.textContent = inr(v);
        const resultEl = document.getElementById('wf-result');
        if (resultEl) resultEl.innerHTML = whatIfSummaryHtml(comp);
      });
    };
    wireSlider('wf-80c', 'extra80C', 'wf-80c-val');
    wireSlider('wf-nps', 'extraNpsSelf', 'wf-nps-val');
    wireSlider('wf-rent', 'annualRentPaid', 'wf-rent-val');
    wireSlider('wf-loan', 'homeLoanInterest', 'wf-loan-val');
  } else if (toolsSubTab === 'tds') {
    document.getElementById('snap-save-btn')?.addEventListener('click', () => {
      const label = (document.getElementById('snap-label') as HTMLInputElement | null)?.value || '';
      const snap = buildSnapshot(label, state, comp, risk, routing.form);
      snapshots = [snap, ...snapshots];
      saveSnapshots(localStorage, snapshots);
      renderToolsPanel(comp, risk, routing);
      showToast(`Saved "${snap.label}".`);
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-snap-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        snapshots = snapshots.filter(s => s.id !== btn.dataset.snapRemove);
        saveSnapshots(localStorage, snapshots);
        renderToolsPanel(comp, risk, routing);
        showToast('Removed snapshot.');
      });
    });
  } else if (toolsSubTab === 'notices') {
    panel.querySelectorAll<HTMLButtonElement>('[data-copy-draft]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const d = drafts[Number(btn.dataset.copyDraft)];
        if (!d) return;
        try {
          await navigator.clipboard.writeText(d.text);
          btn.textContent = 'Copied';
          showToast(`Copied draft reply.`);
          setTimeout(() => (btn.textContent = 'Copy draft'), 1800);
        } catch {
          announce('Clipboard blocked; select the draft text and copy manually.');
        }
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-download-draft]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = drafts[Number(btn.dataset.downloadDraft)];
        if (!d) return;
        downloadText(d.text, `notice-reply-${d.fileSlug}-${new Date().toISOString().slice(0, 10)}.txt`);
        showToast(`Downloaded draft reply.`);
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-log-notice]').forEach(btn => {
      btn.addEventListener('click', () => addNoticeCase(btn.dataset.logNotice || ''));
    });
    document.getElementById('manual-notice-select')?.addEventListener('change', e => {
      manualNoticeId = (e.currentTarget as HTMLSelectElement).value;
      renderToolsPanel(comp, risk, routing);
    });
    document.getElementById('case-add-date')?.addEventListener('change', e => {
      caseAddDate = (e.currentTarget as HTMLInputElement).value || caseAddDate;
    });
    document.getElementById('case-add-btn')?.addEventListener('click', () => {
      const sel = document.getElementById('case-add-select') as HTMLSelectElement | null;
      const dateEl = document.getElementById('case-add-date') as HTMLInputElement | null;
      addNoticeCase(sel?.value || '', dateEl?.value || undefined);
    });
    panel.querySelectorAll<HTMLSelectElement>('[data-case-status]').forEach(sel => {
      sel.addEventListener('change', () => {
        const entry = noticeCases.find(c => c.id === sel.dataset.caseStatus);
        if (!entry) return;
        entry.status = sel.value as NoticeCaseEntry['status'];
        saveNoticeCases(localStorage, noticeCases);
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-case-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        noticeCases = noticeCases.filter(c => c.id !== btn.dataset.caseRemove);
        saveNoticeCases(localStorage, noticeCases);
        renderToolsPanel(comp, risk, routing);
        showToast('Removed notice from log.');
      });
    });
  }
}

function addNoticeCase(noticeId: string, dateReceived?: string): void {
  const notice = NOTICE_CATALOG.find(n => n.id === noticeId);
  if (!notice) return;
  const entry: NoticeCaseEntry = {
    id: `case-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    noticeId: notice.id,
    section: notice.section,
    noticeName: notice.name,
    dateReceived: dateReceived || caseAddDate,
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  noticeCases = [...noticeCases, entry];
  saveNoticeCases(localStorage, noticeCases);
  renderAll();
  showToast(`Added ${notice.section} to notice log.`);
}

function renderRegimeCard(
  title: string,
  b: RegimeBreakdown,
  isWinner: boolean,
  maxTax: number,
  savings: number,
  isOld: boolean
): string {
  const pct = maxTax > 0 ? Math.max(8, Math.round((b.totalTaxPayable / maxTax) * 100)) : 8;
  return `
    <div class="card regime-card ${isWinner ? 'is-winner' : ''}">
      <div class="regime-head">
        <h3>${esc(title)}</h3>
        ${isWinner ? `<span class="badge badge-ok">${savings > 0 ? `Saves ${inr(savings)}` : 'Recommended'}</span>` : ''}
      </div>
      <div>
        <div class="regime-amount">${inr(b.totalTaxPayable)}</div>
        <div class="regime-sub">Total yearly tax</div>
      </div>
      <div class="bar-track" aria-hidden="true"><div class="bar-fill" style="width:${pct}%"></div></div>
      <ul class="ledger">
        <li><span class="ledger-label">Taxable income</span><span class="ledger-val">${inr(b.totalTaxableIncome)}</span></li>
        <li><span class="ledger-label">${isOld ? 'Rent &amp; tax-saving deductions' : 'Standard deduction'}</span><span class="ledger-val">${inr(isOld ? b.hraExemption + b.chapterVIADeductions : b.standardDeduction)}</span></li>
        <li><span class="ledger-label">Tax on regular income</span><span class="ledger-val">${inr(b.normalSlabTax)}</span></li>
        ${b.specialRateTax > 0 ? `<li><span class="ledger-label">Tax on stocks &amp; crypto</span><span class="ledger-val">${inr(b.specialRateTax)}</span></li>` : ''}
        ${b.rebate > 0 ? `<li><span class="ledger-label">Tax rebate (87A)</span><span class="ledger-val">−${inr(b.rebate)}</span></li>` : ''}
        ${b.surcharge > 0 ? `<li><span class="ledger-label">Surcharge</span><span class="ledger-val">${inr(b.surcharge)}</span></li>` : ''}
        <li><span class="ledger-label">Health &amp; Education Cess (4%)</span><span class="ledger-val">${inr(b.cess)}</span></li>
      </ul>
    </div>`;
}

function updateMobileDock(
  routing: ITRRoutingDecision,
  rec: RegimeBreakdown,
  hasDraft: boolean
): void {
  const netLabel = rec.netPayableOrRefund > 0 ? 'You pay' : rec.netPayableOrRefund < 0 ? 'Your refund' : 'Balance';
  const netVal = inr(Math.abs(rec.netPayableOrRefund));

  let ctaHtml = `<button type="button" class="btn btn-primary" data-jump="export">Download ${esc(routing.form)} →</button>`;
  if (activeTab === 'upload') {
    ctaHtml = `<button type="button" class="btn btn-primary" data-jump="verdict">See Your Tax →</button>`;
  } else if (activeTab === 'export') {
    ctaHtml = hasDraft
      ? `<button type="button" class="btn btn-primary" data-dock-download="1">Download ${esc(routing.form)} JSON</button>`
      : `<button type="button" class="btn btn-primary" data-dock-backup="1">Save backup (.json)</button>`;
  }

  mobileDock.innerHTML = `
    <div class="mobile-dock-meta">
      <span class="mobile-dock-label">${esc(routing.form)} · ${netLabel}</span>
      <span class="mobile-dock-val">${netVal}</span>
    </div>
    ${ctaHtml}
  `;
}

function renderAll(): void {
  updateConditionalSections();
  updateInrHints();
  updateAccordionBadges();
  if (defaultNotice) defaultNotice.hidden = !isUntouchedDefault();

  const comp = compareTaxRegimes(state);
  const rec = comp[comp.recommended];
  const routing = routeITRForm(state, rec.grossTotalIncome);
  const risk = runCBDTAndNoticeChecks(state, comp, routing);
  const pack = buildCAAdvisoryPack(state, comp, routing, risk);
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';

  const riskDot = risk.level === 'HIGH' ? 'dot-danger' : risk.level === 'MEDIUM' ? 'dot-warn' : 'dot-ok';
  const issueCount = risk.findings.length;
  syncPickerUI(routing);

  if (checksBadge) {
    if (issueCount > 0) {
      checksBadge.hidden = false;
      checksBadge.textContent = String(issueCount);
    } else {
      checksBadge.hidden = true;
    }
  }

  const regimeCellValue = isEntity
    ? 'Entity rate'
    : `${comp.recommended === 'new' ? 'New Rules' : 'Old Rules'}${comp.savings > 0 ? ` <span class="badge badge-ok">Saves ${inr(comp.savings)}</span>` : ''}`;

  const totalPaid = (state.tdsTotal || 0) + (state.advanceTaxPaid || 0) + (state.selfAssessmentTaxPaid || 0);
  const payLabel = rec.netPayableOrRefund > 0 ? 'You pay' : rec.netPayableOrRefund < 0 ? 'Your refund' : 'Balance';

  verdictBanner.innerHTML = `
    <div class="summary-grid">
      <div class="kpi-cell">
        <span class="kpi-label">Your form</span>
        <span class="kpi-value">${esc(routing.form)}</span>
        <span class="kpi-sub">${esc(FORM_SHORT_REASON[routing.form])}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">${isEntity ? 'Tax type' : 'Best option'}</span>
        <span class="kpi-value">${regimeCellValue}</span>
        <span class="kpi-sub">Total tax ${inr(rec.totalTaxPayable)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">${payLabel}</span>
        <span class="kpi-value">${inr(Math.abs(rec.netPayableOrRefund))}</span>
        <span class="kpi-sub">Already paid ${inr(totalPaid)}</span>
      </div>
      <div class="kpi-cell">
        <span class="kpi-label">Before filing</span>
        <span class="kpi-value"><span class="status-dot ${riskDot}" aria-hidden="true"></span>${issueCount === 0 ? 'All clear' : `${issueCount} to check`}</span>
        <span class="kpi-sub">${issueCount === 0 ? 'Ready to download' : 'Tap Your Tax to view'}</span>
      </div>
      <div class="summary-cta-cell">
        <button type="button" class="btn btn-primary" data-jump="export">File ${esc(routing.form)} →</button>
      </div>
    </div>
  `;

  // STEP 2: YOUR TAX & CHECKS
  const panelVerdict = document.getElementById('panel-verdict') as HTMLElement;
  const maxTax = Math.max(comp.new.totalTaxPayable, comp.old.totalTaxPayable, 1);

  const mainAnswer =
    rec.netPayableOrRefund > 0
      ? `You need to pay ${inr(rec.netPayableOrRefund)}`
      : rec.netPayableOrRefund < 0
        ? `You get a ${inr(Math.abs(rec.netPayableOrRefund))} refund`
        : 'No extra tax to pay (₹0)';

  const subAnswer = isEntity
    ? `File ${routing.form} · Total yearly tax is ${inr(rec.totalTaxPayable)} (${inr(totalPaid)} already paid).`
    : comp.savings > 0
      ? `${comp.recommended === 'new' ? 'New Tax Rules' : 'Old Tax Rules'} save you ${inr(comp.savings)} · File ${routing.form} · Total yearly tax is ${inr(rec.totalTaxPayable)}.`
      : `Both New and Old Rules give the same tax (${inr(rec.totalTaxPayable)}) · File ${routing.form}.`;

  panelVerdict.innerHTML = `
    <div class="hero-verdict ${rec.netPayableOrRefund > 0 && comp.savings === 0 ? 'is-neutral' : ''}">
      <div>
        <h2>${esc(mainAnswer)}</h2>
        <p>${esc(subAnswer)}</p>
      </div>
      <button type="button" class="btn btn-primary" data-jump="export">Download &amp; File ${esc(routing.form)} →</button>
    </div>

    ${
      isEntity
        ? `<div class="card">
            <h3>Entity Tax Breakdown (${esc(routing.form)})</h3>
            <p class="subtitle">Firms, companies, and trusts use fixed statutory rates instead of individual Old vs. New slabs.</p>
            <div class="regime-amount" style="margin-bottom:10px;">${inr(rec.totalTaxPayable)}</div>
            <ul class="ledger">
              <li><span class="ledger-label">Taxable income</span><span class="ledger-val">${inr(rec.totalTaxableIncome)}</span></li>
              <li><span class="ledger-label">Normal tax</span><span class="ledger-val">${inr(rec.normalSlabTax)}</span></li>
              <li><span class="ledger-label">Special rate (stocks &amp; crypto)</span><span class="ledger-val">${inr(rec.specialRateTax)}</span></li>
              <li><span class="ledger-label">Surcharge</span><span class="ledger-val">${inr(rec.surcharge)}</span></li>
              <li><span class="ledger-label">Health &amp; Education Cess (4%)</span><span class="ledger-val">${inr(rec.cess)}</span></li>
            </ul>
          </div>`
        : `<div class="regime-grid">
            ${renderRegimeCard('New Tax Rules (default)', comp.new, comp.recommended === 'new', maxTax, comp.savings, false)}
            ${renderRegimeCard('Old Tax Rules (with deductions)', comp.old, comp.recommended === 'old', maxTax, comp.savings, true)}
          </div>`
    }

    <div class="card">
      <h2>Checks before you file (${risk.findings.length})</h2>
      <p class="subtitle">We check your numbers against Income Tax Department rules so your return doesn't get rejected or flagged.</p>
      ${
        risk.findings.length === 0
          ? '<div class="empty-hint"><span class="badge badge-ok">All clear</span><span>No errors or mismatches found. You can go straight to Step 3 to download your ITR file.</span></div>'
          : `<div class="action-list">${risk.findings
              .map(
                f => `
            <div class="action-item">
              <div class="action-top">
                <span class="badge ${f.category === 'A' ? 'badge-danger' : 'badge-warn'}">${f.category === 'A' ? 'Must fix' : 'Worth checking'}</span>
                <span class="notice-meta">${esc(f.sectionRef)}</span>
              </div>
              <h3>${esc(f.title)}</h3>
              <p>${esc(f.detail)}</p>
              <p class="action-how">What to do: ${esc(f.action)}</p>
            </div>`
              )
              .join('')}</div>`
      }
    </div>

    <details class="card accordion-card">
      <summary class="accordion-head">
        <span class="accordion-title">Full step-by-step checklist (${pack.actions.length} items)</span>
        <span class="accordion-meta">Optional</span>
      </summary>
      <div class="accordion-body">
        <div class="action-list">
          ${pack.actions
            .map(
              a => `
            <div class="action-item">
              <div class="action-top">
                <span class="badge ${a.priority === 'P0_BLOCKER' ? 'badge-danger' : a.priority === 'P1_HIGH_VALUE' ? 'badge-ok' : 'badge-warn'}">${a.priority === 'P0_BLOCKER' ? 'Must fix' : a.priority === 'P1_HIGH_VALUE' ? 'Saves tax' : 'Good to know'}</span>
              </div>
              <h3>${esc(a.title)}</h3>
              <p>${esc(a.why)}</p>
              <p class="action-how">How: ${esc(a.howToExecute)}</p>
            </div>`
            )
            .join('')}
        </div>
      </div>
    </details>
  `;

  // STEP 3: DOWNLOAD & FILE ITR
  const panelExport = document.getElementById('panel-export') as HTMLElement;
  const chatGptUrl = `https://chatgpt.com/?q=${encodeURIComponent(pack.aiExplanationPrompt)}`;
  const claudeUrl = `https://claude.ai/new?q=${encodeURIComponent(pack.aiExplanationPrompt)}`;
  const exportDraft = pack.itrJsonDraft ?? pack.itr1JsonDraft ?? pack.itr2JsonDraft;
  const exportableForms = Object.keys(BUILDERS).join(', ');

  panelExport.innerHTML = `
    <div class="card export-hero">
      <div>
        <div class="action-top">
          <span class="badge badge-ok">Checked against official Income Tax schema</span>
          ${routing.form === 'ITR-7' ? '<span class="badge badge-warn">BETA · Draft schema</span>' : ''}
        </div>
        <h2>Download your ${esc(routing.form)} file</h2>
        <p class="subtitle" style="margin-bottom:0;">This app prepares your verified file locally. You upload it yourself on the government portal.</p>
      </div>
      <div class="btn-row">
        ${
          exportDraft
            ? `<button type="button" id="download-itr-btn" class="btn btn-primary">Download ${esc(routing.form)} JSON</button>`
            : `<span class="badge badge-warn">Auto-JSON covers ${esc(exportableForms)}; copy the numbers below into the ITD utility.</span>`
        }
        <button type="button" id="download-state-btn" class="btn btn-secondary">Save backup (.json)</button>
      </div>
    </div>
    <div id="export-errors" hidden></div>

    <div class="card">
      <h2>How to file on incometax.gov.in (3 steps)</h2>
      <p class="subtitle">Never filed before? Just follow these 3 steps after downloading.</p>
      <ol class="portal-steps">
        <li class="portal-step">
          <span class="portal-num">1</span>
          <div>
            <strong>Download your ${esc(routing.form)} JSON</strong>
            <p>Click the navy button above. It saves a <code>.json</code> file to your Downloads folder.</p>
          </div>
        </li>
        <li class="portal-step">
          <span class="portal-num">2</span>
          <div>
            <strong>Upload on <a href="https://www.incometax.gov.in/iec/foportal/" target="_blank" rel="noopener noreferrer">incometax.gov.in</a></strong>
            <p>Log in with PAN → <strong>e-File → Income Tax Returns → File Income Tax Return</strong> → pick <strong>AY 2026–27</strong> → choose <strong>Offline</strong> → upload your JSON file.</p>
          </div>
        </li>
        <li class="portal-step">
          <span class="portal-num">3</span>
          <div>
            <strong>Check &amp; e-Verify with Aadhaar OTP</strong>
            <p>${rec.netPayableOrRefund > 0 ? `Pay the balance (${inr(rec.netPayableOrRefund)}), then ` : ''}Confirm the numbers match the list below and verify using Aadhaar OTP to finish.</p>
          </div>
        </li>
      </ol>
    </div>

    <div class="card">
      <h2>Your verified numbers (${esc(routing.form)})</h2>
      <p class="subtitle">Compare these figures when you review your return on the portal.</p>

      <div class="mobile-cards">
        ${pack.manualFilingSheet
          .map(
            row => `
          <div class="mobile-row-card">
            <div class="mobile-row-top">
              <strong>${esc(row.schedule)} · ${esc(row.field)}</strong>
              <span class="mobile-row-amt">${esc(row.amountOrValue)}</span>
            </div>
            <div class="mobile-row-sub">${esc(row.note)}</div>
          </div>`
          )
          .join('')}
      </div>

      <div class="table-wrap desktop-table-only">
        <table>
          <thead><tr><th>Schedule</th><th>Field</th><th class="num">Amount / Value</th><th>Note</th></tr></thead>
          <tbody>
            ${pack.manualFilingSheet
              .map(
                row => `<tr>
                  <td><strong>${esc(row.schedule)}</strong></td>
                  <td>${esc(row.field)}</td>
                  <td class="num"><strong>${esc(row.amountOrValue)}</strong></td>
                  <td>${esc(row.note)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <details class="card accordion-card">
      <summary class="accordion-head">
        <span class="accordion-title">Ask ChatGPT or Claude to explain (optional)</span>
        <span class="accordion-meta">Opens external site</span>
      </summary>
      <div class="accordion-body">
        <p class="subtitle">All tax math is already done locally. Clicking below sends only this summary text to ChatGPT or Claude — nothing is sent unless you click.</p>
        <pre class="prompt-box">${esc(pack.aiExplanationPrompt)}</pre>
        <div class="btn-row" style="margin-top:10px;">
          <button type="button" id="copy-prompt-btn" class="btn btn-secondary btn-sm">Copy prompt</button>
          <a href="${claudeUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open in Claude</a>
          <a href="${chatGptUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open in ChatGPT</a>
        </div>
      </div>
    </details>
  `;

  // TAB 4: EXTRA TOOLS
  renderToolsPanel(comp, risk, routing);

  updateMobileDock(routing, rec, Boolean(exportDraft));

  // Wire export buttons
  const dlItr = document.getElementById('download-itr-btn');
  if (dlItr && exportDraft) {
    dlItr.addEventListener('click', () => {
      void validateAndDownloadITR(routing.form, exportDraft, dlItr as HTMLButtonElement);
    });
  }
  document.getElementById('download-state-btn')?.addEventListener('click', () => {
    downloadJson(state, `tax-case-backup-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('Saved backup (.json).');
  });
  document.getElementById('copy-prompt-btn')?.addEventListener('click', async e => {
    const btn = e.currentTarget as HTMLButtonElement;
    try {
      await navigator.clipboard.writeText(pack.aiExplanationPrompt);
      btn.textContent = 'Copied';
      showToast('Copied summary prompt.');
      setTimeout(() => (btn.textContent = 'Copy prompt'), 1800);
    } catch {
      announce('Clipboard blocked; copy from the box above.');
    }
  });
}

interface AjvErrorLike {
  instancePath?: string;
  message?: string;
}

function itrFileName(form: ITRForm): string {
  return `${form.replace('-', '')}_AY2026-27_${(state.pan || 'DRAFT').toUpperCase()}.json`;
}

type AjvValidateFn = ((data: unknown) => boolean) & { errors?: AjvErrorLike[] | null };
const compiledValidators = new Map<ITRForm, AjvValidateFn>();

async function validateAndDownloadITR(
  form: ITRForm,
  draft: Record<string, unknown>,
  btn?: HTMLButtonElement
): Promise<void> {
  const schemaFile = ITR_SCHEMA_FILES[form];
  if (!schemaFile) {
    downloadJson(draft, itrFileName(form));
    return;
  }
  const origLabel = btn?.textContent ?? '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = `Checking ${form} file…`;
  }
  announce(`Checking ${form} JSON against the official Income Tax schema…`);
  try {
    let validate = compiledValidators.get(form);
    if (!validate) {
      const [{ default: AjvDraft04 }, resp] = await Promise.all([
        import('ajv-draft-04'),
        fetch(`./schemas/${schemaFile}`),
      ]);
      if (!resp.ok) throw new Error(`Could not load official schema ${schemaFile} (HTTP ${resp.status}).`);
      const schema = JSON.parse((await resp.text()).replace(/^\uFEFF/, ''));
      const ajv = new AjvDraft04({ allErrors: true, strict: false });
      validate = ajv.compile(schema) as AjvValidateFn;
      compiledValidators.set(form, validate);
    }
    if (validate(draft)) {
      const errBox = document.getElementById('export-errors');
      if (errBox) errBox.hidden = true;
      downloadJson(draft, itrFileName(form));
      showToast(`Downloaded verified ${form} JSON.`);
      announce(`Downloaded official ${form} JSON file.`);
      return;
    }
    showExportErrors(form, (validate.errors ?? []) as AjvErrorLike[]);
    announce(`${form} JSON failed schema check; download blocked.`);
  } catch (err) {
    showExportErrors(form, [{ message: err instanceof Error ? err.message : String(err) }]);
    announce(`${form} export blocked.`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }
}

function showExportErrors(form: ITRForm, errors: AjvErrorLike[]): void {
  const box = document.getElementById('export-errors');
  if (!box) return;
  box.hidden = false;
  box.innerHTML = `
    <div class="card" style="border-color:var(--danger-border); background:var(--danger-bg);">
      <h2 style="color:var(--danger);">${esc(form)} file has missing or invalid fields — download paused</h2>
      <p class="subtitle">Check your <strong>Address &amp; bank</strong> details in Step 1 (PIN code, IFSC, PAN, DOB) and click Download again.</p>
      <ul class="plain-list" style="font-size:0.84rem;">
        ${errors
          .slice(0, 25)
          .map(e => `<li><code>${esc(e.instancePath || '(root)')}</code> — ${esc(e.message || 'invalid')}</li>`)
          .join('')}
      </ul>
      ${errors.length > 25 ? `<p class="subtitle" style="margin-top:8px;">…and ${errors.length - 25} more validation errors.</p>` : ''}
    </div>`;
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function downloadJson(obj: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadText(text: string, fileName: string): void {
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function switchTab(tabId: 'upload' | 'verdict' | 'export' | 'tools'): void {
  activeTab = tabId;
  document.querySelectorAll<HTMLButtonElement>('[role="tab"][data-tab]').forEach(btn => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLElement>('[role="tabpanel"]').forEach(panel => {
    panel.hidden = panel.id !== `panel-${tabId}`;
  });
  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.addEventListener('click', e => {
  const target = e.target as HTMLElement;
  const pickTypeBtn = target.closest<HTMLButtonElement>('[data-pick-type]');
  if (pickTypeBtn?.dataset.pickType) {
    const nextType = pickTypeBtn.dataset.pickType as TaxpayerInput['taxpayerType'];
    state = { ...state, taxpayerType: nextType };
    if (nextType === 'firm_llp' || nextType === 'company' || nextType === 'trust_aop') {
      openDrawer('sec-address');
      if (nextType !== 'trust_aop') openDrawer('sec-business');
    }
    saveState();
    syncFormFromState();
    renderAll();
    return;
  }

  const pickSrcBtn = target.closest<HTMLButtonElement>('[data-pick-source]');
  if (pickSrcBtn?.dataset.pickSource) {
    const src = pickSrcBtn.dataset.pickSource;
    if (src === 'freelance') {
      const nextMode = state.businessMode === 'presumptive_44ada' || state.businessMode === 'presumptive_44ad' ? 'none' : 'presumptive_44ada';
      state = { ...state, businessMode: nextMode };
      if (nextMode !== 'none') openDrawer('sec-business');
    } else if (src === 'fno') {
      const nextMode = state.businessMode === 'regular_books' ? 'none' : 'regular_books';
      state = { ...state, businessMode: nextMode };
      if (nextMode !== 'none') {
        openDrawer('sec-business');
        openDrawer('sec-address');
      }
    } else {
      if (pickedSources.has(src)) {
        pickedSources.delete(src);
      } else {
        pickedSources.add(src);
        if (src === 'stocks' || src === 'crypto') openDrawer('sec-cg');
        if (src === 'housing') openDrawer('sec-housing');
      }
    }
    saveState();
    syncFormFromState();
    renderAll();
    return;
  }

  const tabBtn = target.closest<HTMLButtonElement>('[data-tab]');
  if (tabBtn?.dataset.tab) switchTab(tabBtn.dataset.tab as typeof activeTab);
  const jumpBtn = target.closest<HTMLButtonElement>('[data-jump]');
  if (jumpBtn?.dataset.jump) switchTab(jumpBtn.dataset.jump as typeof activeTab);
  if (target.closest('[data-dock-download]')) {
    document.getElementById('download-itr-btn')?.click();
  }
  if (target.closest('[data-dock-backup]')) {
    document.getElementById('download-state-btn')?.click();
  }
});

// Start from ₹0 button on default example banner
document.getElementById('start-blank-btn')?.addEventListener('click', () => {
  undoResetBackup = {
    state: JSON.parse(JSON.stringify(state)) as TaxpayerInput,
    files: [...uploadedFiles],
  };
  state = { ...BLANK_INPUT };
  saveState();
  syncFormFromState();
  renderAll();
  showToast('Cleared example numbers — type yours or drop Form 16.', 'Undo', () => {
    if (!undoResetBackup) return;
    state = undoResetBackup.state;
    uploadedFiles = undoResetBackup.files;
    undoResetBackup = null;
    saveState();
    syncFormFromState();
    renderAll();
  });
});

// Privacy dialog wiring
const privacyDialog = document.getElementById('privacy-dialog') as HTMLDialogElement | null;
document.getElementById('privacy-btn')?.addEventListener('click', () => {
  if (privacyDialog && typeof privacyDialog.showModal === 'function') {
    privacyDialog.showModal();
  }
});
document.getElementById('privacy-close-btn')?.addEventListener('click', () => privacyDialog?.close());
document.getElementById('privacy-done-btn')?.addEventListener('click', () => privacyDialog?.close());
document.getElementById('clear-all-storage-btn')?.addEventListener('click', () => {
  try {
    localStorage.clear();
  } catch {
    // Ignore
  }
  state = { ...BLANK_INPUT };
  noticeCases = [];
  snapshots = [];
  uploadedFiles = [];
  syncFormFromState();
  renderFileDrawer();
  renderAll();
  privacyDialog?.close();
  showToast('Cleared all saved browser data.');
});

form.addEventListener('input', () => {
  readStateFromForm();
  renderAll();
});
form.addEventListener('change', () => {
  readStateFromForm();
  renderAll();
});
eraSelect.addEventListener('change', () => {
  readStateFromForm();
  renderAll();
});

// Local file dropzone wiring
const dropzone = document.getElementById('dropzone') as HTMLElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;

const KIND_LABELS: Record<string, string> = {
  bank_statement: 'Bank Statement',
  cas_statement: 'CAS (Mutual Funds)',
  form16: 'Form 16',
  form26as_or_ais: 'Form 26AS / AIS',
  donation_80g: '80G Donation',
  rent_agreement: 'Rent / HRA',
  ais_or_prefill_json: 'AIS / Pre-fill JSON',
  broker_or_crypto_sheet: 'Broker / Crypto',
  unknown: 'Document',
};

function renderFileDrawer(): void {
  if (uploadedFiles.length === 0) {
    fileReviewDrawer.hidden = true;
    fileReviewDrawer.innerHTML = '';
    return;
  }
  fileReviewDrawer.hidden = false;
  fileReviewDrawer.innerHTML = uploadedFiles
    .map(({ result: f }, idx) => {
      return `
      <div class="file-chip">
        <div class="file-chip-main">
          <div class="file-chip-meta">
            <strong>${esc(f.fileName)}</strong>
            <span class="badge badge-ok">${esc(KIND_LABELS[f.detectedType] || f.detectedType)}</span>
            ${f.usedOcr ? '<span class="badge badge-warn">Local OCR</span>' : ''}
          </div>
          ${f.extractedNotes.length ? `<div>${f.extractedNotes.map(esc).join(' · ')}</div>` : ''}
          ${f.warnings.length ? `<div class="file-chip-warn">${f.warnings.map(esc).join(' · ')}</div>` : ''}
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-remove-file="${idx}" aria-label="Remove ${esc(f.fileName)}">Remove</button>
      </div>`;
    })
    .join('');
}

function removeFileAt(idx: number): void {
  const rec = uploadedFiles[idx];
  if (!rec) return;
  state = rollbackFilePatch(state, rec.result.patch, rec.previousValues);
  uploadedFiles.splice(idx, 1);
  saveState();
  syncFormFromState();
  renderFileDrawer();
  renderAll();
}

async function ingestSingleFile(file: File, password?: string): Promise<void> {
  parseProgress.hidden = false;
  parseProgress.textContent = `Reading ${file.name} on your device…`;
  const res = await parseLocalFile(file, {
    password,
    onProgress: msg => {
      parseProgress.textContent = `${file.name}: ${msg}`;
    },
  });
  parseProgress.hidden = true;

  if (res.needsPassword) {
    pendingPasswordFile = file;
    passwordBox.hidden = false;
    passwordLabel.textContent = res.incorrectPassword
      ? `Wrong password for "${file.name}". Try again (usually PAN + DOB):`
      : `"${file.name}" is password-protected. Enter its password to unlock locally:`;
    passwordInput.value = '';
    passwordInput.focus();
    announce(`Password required for ${file.name}.`);
    return;
  }

  pendingPasswordFile = null;
  passwordBox.hidden = true;
  const existingIdx = uploadedFiles.findIndex(x => x.result.fileName === file.name);
  if (existingIdx >= 0) removeFileAt(existingIdx);
  const previousValues = snapshotPatchValues(state, res.patch);
  state = { ...state, ...res.patch };
  uploadedFiles = [...uploadedFiles, { result: res, previousValues }];
  saveState();
  syncFormFromState();
  renderFileDrawer();
  renderAll();
  showToast(`Added ${file.name} locally.`);
}

async function handleFiles(files: FileList | null): Promise<void> {
  if (!files || files.length === 0) return;
  for (const f of Array.from(files)) {
    await ingestSingleFile(f);
  }
}

document.getElementById('pdf-unlock-btn')?.addEventListener('click', async () => {
  if (!pendingPasswordFile) return;
  await ingestSingleFile(pendingPasswordFile, passwordInput.value);
});
document.getElementById('pdf-cancel-btn')?.addEventListener('click', () => {
  pendingPasswordFile = null;
  passwordBox.hidden = true;
});
fileReviewDrawer.addEventListener('click', e => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-remove-file]');
  if (!btn) return;
  removeFileAt(Number(btn.dataset.removeFile));
  showToast('Removed file and reverted its numbers.');
});

document.getElementById('browse-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  fileInput.click();
});
dropzone.addEventListener('click', e => {
  if ((e.target as HTMLElement).closest('button')) return;
  fileInput.click();
});
dropzone.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener('change', () => handleFiles(fileInput.files));
dropzone.addEventListener('dragover', e => {
  e.preventDefault();
  dropzone.classList.add('is-drag');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-drag'));
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  dropzone.classList.remove('is-drag');
  handleFiles(e.dataTransfer?.files || null);
});

document.getElementById('sample-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  state = { ...SAMPLE_COMPLEX };
  saveState();
  syncFormFromState();
  renderAll();
  importLog.hidden = false;
  importLog.className = 'import-log';
  importLog.innerHTML =
    '<strong>Loaded sample case:</strong> ₹24L salary, stocks, Binance crypto (Schedule VDA + FA), and an ₹85k AIS salary mismatch.';
  showToast('Loaded complex sample case.');
});

document.getElementById('reset-btn')?.addEventListener('click', e => {
  e.stopPropagation();
  undoResetBackup = {
    state: JSON.parse(JSON.stringify(state)) as TaxpayerInput,
    files: [...uploadedFiles],
  };
  state = { ...BLANK_INPUT };
  uploadedFiles = [];
  pendingPasswordFile = null;
  passwordBox.hidden = true;
  fileInput.value = '';
  saveState();
  syncFormFromState();
  renderFileDrawer();
  renderAll();
  importLog.hidden = true;
  showToast('Cleared all inputs.', 'Undo', () => {
    if (!undoResetBackup) return;
    state = undoResetBackup.state;
    uploadedFiles = undoResetBackup.files;
    undoResetBackup = null;
    saveState();
    syncFormFromState();
    renderFileDrawer();
    renderAll();
    announce('Restored cleared inputs.');
  });
});

syncFormFromState();
renderAll();
