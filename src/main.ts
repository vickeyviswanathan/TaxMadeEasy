import type { ITRForm, TaxEra, TaxpayerInput } from './rules/types';
import { COPY, type LangCode } from './i18n/translations';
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
  LEGACY_STORAGE_KEY,
  NOTICE_CASES_KEY,
  SNAPSHOTS_KEY,
  loadPersistedState,
  savePersistedState,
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
  sec80C_123: 0,
  sec80D_126_self: 0,
  hraExemption: 0,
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

const STARTED_KEY = 'taxmadeeasy.started.v1';
const MODE_KEY = 'taxmadeeasy.mode.v1';
const LANG_KEY = 'taxmadeeasy.lang.v1';

const SIMPLE_FORM_COPY: Record<ITRForm, string> = {
  'ITR-1': 'We picked ITR-1 — the simplest form for salaried people.',
  'ITR-2': 'We picked ITR-2 — needed for shares, mutual funds, crypto, foreign assets, or higher income.',
  'ITR-3': 'We picked ITR-3 — needed for F&O trading or full business accounts.',
  'ITR-4': 'We picked ITR-4 — the simple form for freelancers and small businesses.',
  'ITR-5': 'We picked ITR-5 — the official form for Partnership Firms and LLPs.',
  'ITR-6': 'We picked ITR-6 — the official form for Companies.',
  'ITR-7': 'We picked ITR-7 — the official form for Trusts, Societies, and NGOs.',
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

type StepId = 'start' | 'who' | 'sources' | 'numbers' | 'result' | 'file' | 'tools';
type ViewMode = 'simple' | 'ca';

const hasSavedSession = Boolean(localStorage.getItem(STARTED_KEY));
let viewMode: ViewMode = localStorage.getItem(MODE_KEY) === 'ca' ? 'ca' : 'simple';
const savedLang = localStorage.getItem(LANG_KEY) as LangCode | null;
let currentLang: LangCode = savedLang && savedLang in COPY ? savedLang : 'en';
let state: TaxpayerInput = hasSavedSession ? loadPersistedState(localStorage) : { ...BLANK_INPUT };
let noticeCases: NoticeCaseEntry[] = loadNoticeCases(localStorage);
let manualNoticeId: string = NOTICE_CATALOG[0].id;
let caseAddDate: string = new Date().toISOString().slice(0, 10);
let snapshots: TaxSnapshot[] = loadSnapshots(localStorage);
const whatIf: WhatIfDeltas = { extra80C: 0, extraNpsSelf: 0, annualRentPaid: 0, homeLoanInterest: 0 };

let currentStep: StepId = 'start';
let previousStepForTools: StepId = 'result';
let toolsSubTab: 'whatif' | 'advance' | 'housing' | 'tds' | 'notices' = 'whatif';
const selectedSources = new Set<string>();

interface IngestedFileRecord {
  result: ParsedImportResult;
  previousValues: Record<string, unknown>;
}
let uploadedFiles: IngestedFileRecord[] = [];
let pendingPasswordFile: File | null = null;
let toastTimer: number | null = null;

const taxForm = document.getElementById('tax-form') as HTMLFormElement;
const filingForm = document.getElementById('filing-details-form') as HTMLFormElement;
const eraSelect = document.getElementById('era-select') as HTMLSelectElement;
const langSelect = document.getElementById('lang-select') as HTMLSelectElement | null;
const liveStatus = document.getElementById('live-status') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const wizardNav = document.getElementById('wizard-nav') as HTMLElement;
const caNav = document.getElementById('ca-nav') as HTMLElement;
const wizardStepLabel = document.getElementById('wizard-step-label') as HTMLElement;
const progressTrack = document.getElementById('progress-track') as HTMLElement;
const progressFill = document.getElementById('progress-fill') as HTMLElement;
const fileInput = document.getElementById('file-input') as HTMLInputElement;
const parseProgress = document.getElementById('parse-progress') as HTMLElement;
const passwordBox = document.getElementById('pdf-password-box') as HTMLElement;
const passwordLabel = document.getElementById('pdf-password-label') as HTMLElement;
const passwordInput = document.getElementById('pdf-password-input') as HTMLInputElement;
const fileReviewDrawer = document.getElementById('file-review-drawer') as HTMLElement;
const startResumeBtn = document.getElementById('start-resume-btn') as HTMLButtonElement | null;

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

function showToast(message: string): void {
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastEl.hidden = false;
  toastEl.innerHTML = `<span>${esc(message)}</span>`;
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, 4000);
}

function saveState(): void {
  try {
    localStorage.setItem(STARTED_KEY, '1');
    savePersistedState(localStorage, state);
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

function syncFormsFromState(): void {
  eraSelect.value = state.era;
  for (const formEl of [taxForm, filingForm]) {
    for (const el of Array.from(formEl.elements)) {
      const input = el as HTMLInputElement | HTMLSelectElement;
      if (!input.name) continue;
      const val = getPath(state, input.name);
      if (input instanceof HTMLInputElement && input.type === 'checkbox') {
        input.checked = Boolean(val);
      } else if (val === undefined || val === null || (input instanceof HTMLInputElement && input.type === 'number' && val === 0)) {
        input.value = '';
      } else {
        input.value = String(val);
      }
    }
  }
}

function readStateFromForms(): void {
  const next = JSON.parse(JSON.stringify(state)) as Record<string, unknown>;
  next.era = eraSelect.value as TaxEra;
  for (const formEl of [taxForm, filingForm]) {
    for (const el of Array.from(formEl.elements)) {
      const input = el as HTMLInputElement | HTMLSelectElement;
      if (!input.name) continue;
      // Preserve values inside conditionally-hidden cards (other entity/source groups)
      if ((input as HTMLElement).closest('fieldset[hidden], #entity-fields[hidden], #business-books-fields[hidden]')) {
        continue;
      }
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
  }
  state = next as unknown as TaxpayerInput;
  saveState();
}

function syncSourcesFromState(): void {
  if (state.stcg111A > 0 || state.ltcg112A > 0 || state.otherCapitalGains > 0) selectedSources.add('stocks');
  if (state.vdaNetGain > 0 || state.vdaLoss > 0 || state.usesForeignCryptoExchange || state.hasForeignAssetsOrIncome) {
    selectedSources.add('crypto');
  }
  if (state.businessMode === 'presumptive_44ad' || state.businessMode === 'presumptive_44ada') {
    selectedSources.add('freelance');
  }
  if (state.businessMode === 'regular_books' || state.foTurnover > 0 || state.foNetProfit !== 0) {
    selectedSources.add('fno');
  }
  if (
    state.housePropertyCount > 0 ||
    state.netHousePropertyIncome !== 0 ||
    (state.annualRentPaid || 0) > 0 ||
    (state.homeLoanInterest || 0) > 0 ||
    (state.hraExemption || 0) > 0
  ) {
    selectedSources.add('housing');
  }
}

function applyLanguage(): void {
  const c = COPY[currentLang] ?? COPY.en;
  document.documentElement.lang = currentLang;
  if (langSelect) langSelect.value = currentLang;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n as keyof typeof c | undefined;
    if (key && c[key]) el.textContent = c[key];
  });
}

function updateSourceTogglesUI(): void {
  const c = COPY[currentLang] ?? COPY.en;
  document.querySelectorAll<HTMLButtonElement>('[data-source]').forEach(btn => {
    const on = selectedSources.has(btn.dataset.source || '');
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  const nextBtn = document.getElementById('sources-next-btn');
  if (nextBtn) {
    nextBtn.textContent =
      selectedSources.size === 0 ? c.srcNoneBtn : `Continue (${selectedSources.size} selected) →`;
  }
}

function updateVisibleNumberGroups(): void {
  const isCa = viewMode === 'ca';
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';
  const showCore = !isEntity;
  const showStocks = !isEntity && (isCa || selectedSources.has('stocks'));
  const showCrypto = !isEntity && (isCa || selectedSources.has('crypto'));
  const showBiz =
    isCa ||
    selectedSources.has('freelance') ||
    selectedSources.has('fno') ||
    state.taxpayerType === 'firm_llp' ||
    state.taxpayerType === 'company';
  const showHousing = !isEntity && (isCa || selectedSources.has('housing'));
  const showBooks =
    state.businessMode === 'regular_books' || state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company';
  const showEntityCard = isEntity || showBooks;

  const setHidden = (id: string, hidden: boolean): void => {
    const el = document.getElementById(id);
    if (el) el.hidden = hidden;
  };
  setHidden('grp-ca-profile', !isCa);
  setHidden('ca-sample-btn', !isCa);
  setHidden('grp-core', !showCore);
  setHidden('grp-stocks', !showStocks);
  setHidden('grp-crypto', !showCrypto);
  setHidden('grp-business', !showBiz);
  setHidden('grp-housing', !showHousing);
  setHidden('grp-entity', !showEntityCard);
  setHidden('entity-fields', !isEntity);
  setHidden('business-books-fields', !showBooks);
}

function updateSalarySanityNudge(): void {
  const el = document.getElementById('salary-sanity-nudge');
  if (!el) return;
  const s = state.grossSalary || 0;
  if (viewMode === 'simple' && s > 0 && s <= 150_000) {
    el.hidden = false;
    el.textContent = `Entered ${inr(s)} — is that monthly? Enter your full 12-month yearly total.`;
  } else {
    el.hidden = true;
  }
}

function setViewMode(mode: ViewMode): void {
  viewMode = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Ignore
  }
  document.body.classList.toggle('mode-ca', mode === 'ca');
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(btn => {
    const active = btn.dataset.mode === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (mode === 'ca' && (currentStep === 'start' || currentStep === 'who' || currentStep === 'sources')) {
    goToStep('numbers');
  } else {
    goToStep(currentStep);
  }
}

function updateInrHints(): void {
  document.querySelectorAll<HTMLElement>('[data-hint-for]').forEach(el => {
    const key = el.dataset.hintFor;
    if (!key) return;
    const raw = getPath(state, key);
    el.textContent = typeof raw === 'number' && raw !== 0 ? shortInr(raw) : '';
  });
}

function goToStep(step: StepId): void {
  if (step === 'tools' && currentStep !== 'tools') {
    previousStepForTools = currentStep;
  }
  currentStep = step;

  const steps: StepId[] = ['start', 'who', 'sources', 'numbers', 'result', 'file', 'tools'];
  for (const s of steps) {
    const el = document.getElementById(`step-${s}`);
    if (el) el.hidden = s !== step;
  }

  const isCa = viewMode === 'ca';
  const showSimpleNav = !isCa && step !== 'start';
  wizardNav.hidden = !showSimpleNav;
  progressTrack.hidden = !showSimpleNav || step === 'tools';
  caNav.hidden = !isCa;

  document.querySelectorAll<HTMLButtonElement>('[data-ca-step]').forEach(btn => {
    const active = btn.dataset.caStep === step;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const navToolsBtn = document.getElementById('nav-tools-btn');
  if (navToolsBtn) navToolsBtn.hidden = step === 'tools' || step === 'who' || step === 'sources';

  const meta: Record<StepId, { label: string; pct: number }> = {
    start: { label: '', pct: 0 },
    who: { label: 'Step 1 of 3 · Who', pct: 25 },
    sources: { label: 'Step 2 of 3 · Income', pct: 50 },
    numbers: { label: 'Step 3 of 3 · Numbers', pct: 75 },
    result: { label: 'Your Tax Summary', pct: 100 },
    file: { label: 'Download & File ITR', pct: 100 },
    tools: { label: 'Extra Tools', pct: 100 },
  };
  wizardStepLabel.textContent = meta[step].label;
  progressFill.style.width = `${meta[step].pct}%`;

  renderAll();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function goBack(): void {
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';
  if (currentStep === 'who') goToStep('start');
  else if (currentStep === 'sources') goToStep('who');
  else if (currentStep === 'numbers') goToStep(isEntity ? 'who' : 'sources');
  else if (currentStep === 'result') goToStep('numbers');
  else if (currentStep === 'file') goToStep('result');
  else if (currentStep === 'tools') goToStep(previousStepForTools || 'result');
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
        ${isWinner ? `<span class="badge badge-ok">${savings > 0 ? `Saves ${inr(savings)}` : 'Best'}</span>` : ''}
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
    return '<div class="empty-hint">Move any slider above to test how extra investments, rent, or home-loan interest affect your tax.</div>';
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
  const panel = document.getElementById('step-tools') as HTMLElement;
  const plan = buildAdvanceTaxPlan(state, comp);
  const tds = buildTdsTracker(state, comp);
  const housing = optimizeHousing(state, comp);
  const ctx: NoticeContext = { input: state, comparison: comp, noticeReport: risk };
  const assessments = assessNotices(state, comp, risk);
  const drafts: RenderedDraft[] = [];

  const max80C = Math.max(0, 150_000 - Math.min(150_000, state.sec80C_123 || 0));
  const maxNps = Math.max(0, 50_000 - Math.min(50_000, state.sec80CCD1B_npsSelf || 0));

  const subtabsHtml = `
    <h2 class="q-title">Extra Tools</h2>
    <p class="q-sub">Optional calculators and notice replies using your current numbers.</p>
    <div class="subtabs" role="tablist" aria-label="Extra tools">
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'whatif'}" class="subtab ${toolsSubTab === 'whatif' ? 'is-active' : ''}" data-tool-sub="whatif">What-If</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'advance'}" class="subtab ${toolsSubTab === 'advance' ? 'is-active' : ''}" data-tool-sub="advance">Advance Tax</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'housing'}" class="subtab ${toolsSubTab === 'housing' ? 'is-active' : ''}" data-tool-sub="housing">Rent vs Loan</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'tds'}" class="subtab ${toolsSubTab === 'tds' ? 'is-active' : ''}" data-tool-sub="tds">TDS &amp; Snapshots</button>
      <button type="button" role="tab" aria-selected="${toolsSubTab === 'notices'}" class="subtab ${toolsSubTab === 'notices' ? 'is-active' : ''}" data-tool-sub="notices">Notices &amp; Rules</button>
    </div>`;

  let bodyHtml = '';
  if (toolsSubTab === 'whatif') {
    bodyHtml = `
      <div class="card">
        <h2>Test "What-If" Tax Savings</h2>
        <p class="subtitle">Your saved numbers won't change while you slide.</p>
        <div class="whatif-grid">
          <div class="whatif-item">
            <div class="whatif-head"><span>Extra 80C (room ${inr(max80C)})</span><span class="whatif-val" id="wf-80c-val">${inr(whatIf.extra80C ?? 0)}</span></div>
            <input type="range" id="wf-80c" min="0" max="${max80C}" step="500" value="${whatIf.extra80C ?? 0}" ${max80C === 0 ? 'disabled' : ''} />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Extra NPS (room ${inr(maxNps)})</span><span class="whatif-val" id="wf-nps-val">${inr(whatIf.extraNpsSelf ?? 0)}</span></div>
            <input type="range" id="wf-nps" min="0" max="${maxNps}" step="500" value="${whatIf.extraNpsSelf ?? 0}" ${maxNps === 0 ? 'disabled' : ''} />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Yearly rent paid</span><span class="whatif-val" id="wf-rent-val">${inr(whatIf.annualRentPaid ?? 0)}</span></div>
            <input type="range" id="wf-rent" min="0" max="600000" step="5000" value="${whatIf.annualRentPaid ?? 0}" />
          </div>
          <div class="whatif-item">
            <div class="whatif-head"><span>Home-loan interest</span><span class="whatif-val" id="wf-loan-val">${inr(whatIf.homeLoanInterest ?? 0)}</span></div>
            <input type="range" id="wf-loan" min="0" max="200000" step="5000" value="${whatIf.homeLoanInterest ?? 0}" />
          </div>
        </div>
        <div id="wf-result">${whatIfSummaryHtml(comp)}</div>
      </div>`;
  } else if (toolsSubTab === 'advance') {
    bodyHtml = `
      <div class="card">
        <h2>Advance Tax &amp; Interest (234B / 234C)</h2>
        <p class="subtitle">Tax base after TDS: <strong>${inr(plan.netLiability)}</strong>.${plan.advanceTaxApplicable ? '' : ' Under ₹10,000 — advance tax does not apply.'}</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Quarter</th><th class="num">%</th><th class="num">Due</th><th class="num">Paid</th><th class="num">Short</th><th class="num">234C</th></tr></thead>
            <tbody>
              ${plan.installments
                .map(
                  q => `<tr>
                <td><strong>${q.quarter}</strong> <small class="notice-meta">(${q.dueDate})</small></td>
                <td class="num">${Math.round(q.cumulativeRate * 100)}%</td>
                <td class="num">${inr(q.expectedCumulative)}</td>
                <td class="num">${inr(q.paidCumulative)}</td>
                <td class="num">${q.shortfall > 0 ? inr(q.shortfall) : '—'}</td>
                <td class="num">${q.interest234C > 0 ? inr(q.interest234C) : '—'}</td>
              </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <p class="action-how" style="margin-top:12px;">234B interest: <strong>${inr(plan.interest234B)}</strong> · 234C interest: <strong>${inr(plan.interest234C)}</strong></p>
      </div>`;
  } else if (toolsSubTab === 'housing') {
    bodyHtml = `
      <div class="card">
        <h2>Rent (HRA) vs. Home Loan</h2>
        <p class="subtitle">Estimated HRA benefit: <strong>${inr(housing.computedHraExemption)}</strong> · Home-loan interest cap: <strong>${inr(housing.cappedLoanInterest)}</strong>.</p>
        ${
          housing.applicable
            ? `<div class="table-wrap"><table>
                <thead><tr><th>Option</th><th class="num">Taxable</th><th class="num">Tax</th><th>Note</th></tr></thead>
                <tbody>${housing.scenarios
                  .map(
                    s => `<tr class="${s.id === housing.bestScenarioId ? 'is-winner' : ''}">
                    <td><strong>${esc(s.label)}</strong></td>
                    <td class="num">${inr(s.totalTaxableIncome)}</td>
                    <td class="num"><strong>${inr(s.totalTaxPayable)}</strong></td>
                    <td><small>${esc(s.note)}</small></td>
                  </tr>`
                  )
                  .join('')}</tbody>
              </table></div>
              <p class="action-how" style="margin-top:10px;">${esc(housing.recommendation)}</p>`
            : `<div class="empty-hint">${esc(housing.recommendation)}</div>`
        }
      </div>`;
  } else if (toolsSubTab === 'tds') {
    bodyHtml = `
      <div class="card">
        <h2>Tax Already Cut (TDS) Check</h2>
        <p class="subtitle">${tds.shortfallRisk ? `<span class="badge badge-warn">Possible shortfall ${inr(tds.shortfall)}</span>` : '<span class="badge badge-ok">TDS looks sufficient</span>'}</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Source</th><th class="num">Expected</th><th class="num">Recorded</th></tr></thead>
          <tbody>
            ${tds.buckets
              .map(
                b => `<tr><td><strong>${esc(b.label)}</strong></td><td class="num">${b.expected > 0 ? inr(b.expected) : '—'}</td><td class="num">${b.actual === null ? 'in total TDS' : inr(b.actual)}</td></tr>`
              )
              .join('')}
            <tr><td><strong>Total</strong></td><td class="num"><strong>${inr(tds.expectedTotal)}</strong></td><td class="num"><strong>${inr(tds.actualTotal)}</strong></td></tr>
          </tbody>
        </table></div>
      </div>
      <div class="card">
        <h2>Saved Snapshots</h2>
        <div class="case-add-row">
          <label>Label <input type="text" id="snap-label" maxlength="60" placeholder="e.g. Before adding NPS" /></label>
          <span></span>
          <button type="button" id="snap-save-btn" class="btn btn-primary">Save snapshot</button>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Saved</th><th>Form</th><th class="num">Tax</th><th></th></tr></thead>
          <tbody>
            ${
              snapshots.length === 0
                ? '<tr><td colspan="4">No saved snapshots yet.</td></tr>'
                : snapshots
                    .map(
                      s => `<tr><td><strong>${esc(s.label)}</strong> <small class="notice-meta">(${esc(s.savedAt.slice(0, 10))})</small></td><td>${esc(s.form)}</td><td class="num"><strong>${inr(s.totalTaxPayable)}</strong></td><td><button type="button" class="btn btn-ghost btn-sm" data-snap-remove="${esc(s.id)}">Remove</button></td></tr>`
                    )
                    .join('')
            }
          </tbody>
        </table></div>
      </div>`;
  } else {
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
    const manual = NOTICE_CATALOG.find(n => n.id === manualNoticeId) ?? NOTICE_CATALOG[0];
    const manualIdx =
      drafts.push({ noticeId: manual.id, fileSlug: manual.id.toLowerCase(), name: manual.name, text: manual.draftReply(ctx) }) - 1;

    bodyHtml = `
      <div class="card">
        <h2>Tax Notices &amp; Draft Replies</h2>
        <p class="subtitle">Drafts are starting points only — verify your records and consult a CA for serious notices (148, scrutiny).</p>
        ${
          assessments.length === 0
            ? '<div class="empty-hint"><span class="badge badge-ok">All clear</span><span>No notices triggered on your current numbers.</span></div>'
            : `<div class="action-list">${assessments
                .map(a => {
                  const idx =
                    drafts.push({ noticeId: a.notice.id, fileSlug: a.notice.id.toLowerCase(), name: a.notice.name, text: a.draft }) - 1;
                  return `<div class="action-item">
                    <div class="action-top"><span class="badge ${a.notice.likelihood === 'HIGH' ? 'badge-danger' : 'badge-warn'}">${a.notice.likelihood === 'HIGH' ? 'Likely' : 'Watch'}</span><strong>${esc(a.notice.section)}</strong></div>
                    <h3>${esc(a.notice.name)}</h3>
                    <p>${esc(a.notice.summary)}</p>
                    <p class="notice-deadline"><strong>Deadline:</strong> ${esc(a.notice.deadlineRule)}</p>
                    ${draftBlock(idx)}
                  </div>`;
                })
                .join('')}</div>`
        }
      </div>
      <div class="card">
        <h2>Got a Notice? Pick the Section</h2>
        <div class="field-row">
          <label>Notice Type
            <select id="manual-notice-select">
              ${NOTICE_CATALOG.map(n => `<option value="${esc(n.id)}" ${n.id === manual.id ? 'selected' : ''}>${esc(n.section)} — ${esc(n.name)}</option>`).join('')}
            </select>
          </label>
        </div>
        <div class="action-item" style="margin-top:10px;">
          <h3>${esc(manual.section)} — ${esc(manual.name)}</h3>
          <p>${esc(manual.summary)}</p>
          <p class="notice-deadline"><strong>Deadline:</strong> ${esc(manual.deadlineRule)}</p>
          <ol class="notice-steps">${manual.responseSteps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>
          ${draftBlock(manualIdx)}
        </div>
      </div>
      <details class="card accordion-card">
        <summary class="accordion-head">
          <span class="accordion-title">Tax Law Reference (1961 Act ↔ 2025 Act)</span>
          <span class="accordion-meta">${TAX_RULES_REGISTRY.length} rules</span>
        </summary>
        <div class="accordion-body">
          <div class="table-wrap"><table>
            <thead><tr><th>Rule</th><th>Section</th><th>Formula</th></tr></thead>
            <tbody>${TAX_RULES_REGISTRY.map(r => `<tr><td><strong>${esc(r.title)}</strong></td><td><small>${esc(formatSectionRef(r, state.era))}</small></td><td><code>${esc(r.calculation_formula)}</code></td></tr>`).join('')}</tbody>
          </table></div>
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
    const wire = (id: string, key: keyof WhatIfDeltas, valId: string): void => {
      document.getElementById(id)?.addEventListener('input', e => {
        const v = Number((e.currentTarget as HTMLInputElement).value) || 0;
        whatIf[key] = v;
        const valEl = document.getElementById(valId);
        if (valEl) valEl.textContent = inr(v);
        const resEl = document.getElementById('wf-result');
        if (resEl) resEl.innerHTML = whatIfSummaryHtml(comp);
      });
    };
    wire('wf-80c', 'extra80C', 'wf-80c-val');
    wire('wf-nps', 'extraNpsSelf', 'wf-nps-val');
    wire('wf-rent', 'annualRentPaid', 'wf-rent-val');
    wire('wf-loan', 'homeLoanInterest', 'wf-loan-val');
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
          showToast('Copied draft reply.');
          setTimeout(() => (btn.textContent = 'Copy draft'), 1800);
        } catch {
          announce('Clipboard blocked.');
        }
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-download-draft]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = drafts[Number(btn.dataset.downloadDraft)];
        if (!d) return;
        downloadText(d.text, `notice-reply-${d.fileSlug}-${new Date().toISOString().slice(0, 10)}.txt`);
      });
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-log-notice]').forEach(btn => {
      btn.addEventListener('click', () => {
        const n = NOTICE_CATALOG.find(x => x.id === btn.dataset.logNotice);
        if (!n) return;
        noticeCases = [
          ...noticeCases,
          {
            id: `case-${Date.now()}`,
            noticeId: n.id,
            section: n.section,
            noticeName: n.name,
            dateReceived: caseAddDate,
            status: 'open',
            createdAt: new Date().toISOString(),
          },
        ];
        saveNoticeCases(localStorage, noticeCases);
        showToast(`Logged ${n.section}.`);
      });
    });
    document.getElementById('manual-notice-select')?.addEventListener('change', e => {
      manualNoticeId = (e.currentTarget as HTMLSelectElement).value;
      renderToolsPanel(comp, risk, routing);
    });
  }
}

function renderAll(): void {
  if (startResumeBtn) startResumeBtn.hidden = !Boolean(localStorage.getItem(STARTED_KEY));

  updateSourceTogglesUI();
  updateVisibleNumberGroups();
  updateInrHints();
  updateSalarySanityNudge();

  const comp = compareTaxRegimes(state);
  const rec = comp[comp.recommended];
  const routing = routeITRForm(state, rec.grossTotalIncome);
  const risk = runCBDTAndNoticeChecks(state, comp, routing);
  const pack = buildCAAdvisoryPack(state, comp, routing, risk);
  const isEntity =
    state.taxpayerType === 'firm_llp' || state.taxpayerType === 'company' || state.taxpayerType === 'trust_aop';

  const numbersReason = document.getElementById('numbers-form-reason');
  if (numbersReason) {
    numbersReason.textContent =
      viewMode === 'ca'
        ? `${routing.form} · ${routing.reasons[0] || ''}`
        : SIMPLE_FORM_COPY[routing.form];
  }

  // Update address badge
  const addrMeta = document.getElementById('meta-address');
  if (addrMeta) {
    const hasBank = Boolean(state.addressProfile?.bankAccounts?.[0]?.ifsc && state.addressProfile?.bankAccounts?.[0]?.accountNumber);
    const hasAddr = Boolean(state.addressProfile?.city && state.addressProfile?.pincode);
    addrMeta.textContent = hasBank && hasAddr ? 'Ready' : 'Check before download';
    addrMeta.className = `accordion-meta ${hasBank && hasAddr ? 'is-ok' : 'is-warn'}`;
  }

  // SCREEN 4: YOUR ANSWER
  if (currentStep === 'result') {
    const c = COPY[currentLang] ?? COPY.en;
    const resEl = document.getElementById('step-result') as HTMLElement;
    const totalPaid = (state.tdsTotal || 0) + (state.advanceTaxPaid || 0) + (state.selfAssessmentTaxPaid || 0);
    const maxTax = Math.max(comp.new.totalTaxPayable, comp.old.totalTaxPayable, 1);

    const headline =
      rec.netPayableOrRefund > 0
        ? c.payHeadline.replace('{amt}', inr(rec.netPayableOrRefund))
        : rec.netPayableOrRefund < 0
          ? c.refundHeadline.replace('{amt}', inr(Math.abs(rec.netPayableOrRefund)))
          : c.zeroHeadline;

    const sub = isEntity
      ? `Total yearly tax is ${inr(rec.totalTaxPayable)} (${inr(totalPaid)} already paid). ${routing.reasons[0] || ''}`
      : comp.savings > 0
        ? `${comp.recommended === 'new' ? 'New Tax Rules' : 'Old Tax Rules'} save you ${inr(comp.savings)} compared to ${comp.recommended === 'new' ? 'Old' : 'New'} Rules. Total tax is ${inr(rec.totalTaxPayable)}.`
        : `Both New and Old Rules give the same total tax (${inr(rec.totalTaxPayable)}).`;

    const formLine = viewMode === 'ca' ? routing.reasons[0] || '' : SIMPLE_FORM_COPY[routing.form];
    const netLineLabel =
      rec.netPayableOrRefund > 0 ? c.receiptPay : rec.netPayableOrRefund < 0 ? c.receiptRefund : c.receiptZero;

    const needsAuditDate = comp.taxAuditRequired || state.taxpayerType === 'company';
    const dueDate = needsAuditDate ? '31 Oct 2026 (audit)' : '31 Jul 2026';

    const proofNote =
      !isEntity && comp.recommended === 'new'
        ? `<div class="proof-note">✓ ${esc(c.newNoProofs)}</div>`
        : '';

    const regimeHint = isEntity
      ? ''
      : '<p class="subtitle" style="margin-bottom:10px;">New Rules = lower tax rates, no paperwork. Old Rules = only cheaper if you have large rent, insurance, or tax-saving claims.</p>';

    resEl.innerHTML = `
      <div class="answer-hero ${rec.netPayableOrRefund > 0 ? 'is-pay' : ''}">
        <div class="answer-kicker">
          <span class="badge badge-ok">${esc(routing.form)}</span>
          <span class="badge badge-warn">${esc(c.deadlineLabel)}: ${dueDate}</span>
        </div>
        <p style="margin:0 0 8px; font-size:0.86rem; color:var(--muted);">${esc(formLine)}</p>
        <h1>${esc(headline)}</h1>
        <p>${esc(sub)}</p>
        ${proofNote}
        <ul class="receipt-box">
          <li><span>${esc(c.receiptTax)}</span><span class="num">${inr(rec.totalTaxPayable)}</span></li>
          <li><span>${esc(c.receiptPaid)}</span><span class="num">− ${inr(totalPaid)}</span></li>
          <li class="receipt-total"><span>${esc(netLineLabel)}</span><span class="num">${inr(Math.abs(rec.netPayableOrRefund))}</span></li>
        </ul>
        <div class="answer-actions">
          <button type="button" id="go-file-btn" class="btn btn-primary btn-lg">${viewMode === 'ca' ? `Export Official ${esc(routing.form)} JSON →` : esc(c.downloadFileBtn)}</button>
          <button type="button" id="print-summary-btn" class="btn btn-secondary">${esc(c.printSummaryBtn)}</button>
          <button type="button" id="edit-numbers-btn" class="btn btn-ghost">${esc(c.editNumbersBtn)}</button>
        </div>
      </div>

      ${regimeHint}

      ${
        isEntity
          ? `<div class="card">
              <h2>Entity Tax Breakdown (${esc(routing.form)})</h2>
              <div class="regime-amount" style="margin:8px 0 12px;">${inr(rec.totalTaxPayable)}</div>
              <ul class="ledger">
                <li><span class="ledger-label">Taxable income</span><span class="ledger-val">${inr(rec.totalTaxableIncome)}</span></li>
                <li><span class="ledger-label">Normal tax</span><span class="ledger-val">${inr(rec.normalSlabTax)}</span></li>
                <li><span class="ledger-label">Stocks &amp; crypto tax</span><span class="ledger-val">${inr(rec.specialRateTax)}</span></li>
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
        ${
          risk.findings.length === 0
            ? '<div class="empty-hint"><span class="badge badge-ok">All clear</span><span>No errors or mismatches found. You are ready to download your ITR file.</span></div>'
            : `<div class="action-list">${risk.findings
                .map(
                  f => `<div class="action-item">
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

      <div style="text-align:center; margin-top:10px;">
        <button type="button" id="open-tools-from-result" class="text-link">Need What-If simulator, Advance Tax, or Tax Notice replies? Open Extra Tools →</button>
      </div>
    `;

    document.getElementById('go-file-btn')?.addEventListener('click', () => goToStep('file'));
    document.getElementById('print-summary-btn')?.addEventListener('click', () => window.print());
    document.getElementById('edit-numbers-btn')?.addEventListener('click', () => goToStep('numbers'));
    document.getElementById('open-tools-from-result')?.addEventListener('click', () => goToStep('tools'));
  }

  // SCREEN 5: DOWNLOAD & FILE ITR
  if (currentStep === 'file') {
    const c = COPY[currentLang] ?? COPY.en;
    const heroSlot = document.getElementById('file-hero-slot') as HTMLElement;
    const bodySlot = document.getElementById('file-body-slot') as HTMLElement;
    const exportDraft = pack.itrJsonDraft ?? pack.itr1JsonDraft ?? pack.itr2JsonDraft;

    const challanHtml =
      rec.netPayableOrRefund > 0
        ? `<details class="challan-box">
            <summary>${esc(c.challanTitle.replace('{amt}', inr(rec.netPayableOrRefund)))}</summary>
            <p>${esc(c.challanBody)}</p>
          </details>`
        : '';

    heroSlot.innerHTML = `
      <div class="card">
        <div class="action-top">
          <span class="badge badge-ok">Checked against official Income Tax rules</span>
          ${routing.form === 'ITR-7' ? '<span class="badge badge-warn">BETA · Draft schema</span>' : ''}
        </div>
        <h2>${viewMode === 'ca' ? `Download Official ${esc(routing.form)} JSON` : 'Download your ready-to-upload tax file'}</h2>
        <p class="subtitle">${viewMode === 'ca' ? 'Validated against vendored CBDT draft-04 JSON schema before download.' : `Saves your official ${esc(routing.form)} (.json) file to your Downloads folder — accepted directly by incometax.gov.in.`}</p>
        <div class="file-cta-row">
          ${exportDraft ? `<button type="button" id="download-itr-btn" class="btn btn-primary btn-lg">${viewMode === 'ca' ? `Download ${esc(routing.form)} JSON` : 'Download Your Tax File'}</button>` : ''}
          <button type="button" id="file-print-btn" class="btn btn-secondary">${esc(c.printSummaryBtn)}</button>
          <button type="button" id="download-state-btn" class="btn btn-ghost">Save backup (.json)</button>
        </div>
        ${challanHtml}
        <div id="export-errors" hidden></div>
      </div>`;

    bodySlot.innerHTML = `
      <div class="card">
        <h2>${esc(c.portalTitle)}</h2>
        <ol class="portal-steps">
          <li class="portal-step">
            <label class="portal-check">
              <input type="checkbox" data-portal-tick="1" />
              <div>
                <strong>1. Download your ${esc(routing.form)} file</strong>
                <p>Click the navy button above. It saves the file to your Downloads folder.</p>
              </div>
            </label>
          </li>
          <li class="portal-step">
            <label class="portal-check">
              <input type="checkbox" data-portal-tick="2" />
              <div>
                <strong>2. Upload on <a href="https://www.incometax.gov.in/iec/foportal/" target="_blank" rel="noopener noreferrer">incometax.gov.in</a></strong>
                <p>Log in with PAN → <strong>e-File → Income Tax Returns → File Income Tax Return</strong> → pick <strong>AY 2026–27</strong> → choose <strong>Offline</strong> → upload the downloaded file.</p>
              </div>
            </label>
          </li>
          <li class="portal-step">
            <label class="portal-check">
              <input type="checkbox" data-portal-tick="3" />
              <div>
                <strong>3. Check &amp; e-Verify with Aadhaar OTP</strong>
                <p>${rec.netPayableOrRefund > 0 ? `Pay ${inr(rec.netPayableOrRefund)} balance tax, then ` : ''}Confirm the numbers match below and verify with Aadhaar OTP to finish.</p>
              </div>
            </label>
          </li>
        </ol>
      </div>

      <details class="card accordion-card" ${viewMode === 'ca' ? 'open' : ''}>
        <summary class="accordion-head">
          <span class="accordion-title">${viewMode === 'ca' ? `Schedule-by-Schedule Filing Sheet (${esc(routing.form)})` : `View full schedule breakdown (${esc(routing.form)})`}</span>
          <span class="accordion-meta">${pack.manualFilingSheet.length} rows</span>
        </summary>
        <div class="accordion-body">
          <div class="mobile-cards">
            ${pack.manualFilingSheet
              .map(
                row => `<div class="mobile-row-card">
                  <div class="mobile-row-top"><strong>${esc(row.schedule)} · ${esc(row.field)}</strong><span class="mobile-row-amt">${esc(row.amountOrValue)}</span></div>
                  <div class="mobile-row-sub">${esc(row.note)}</div>
                </div>`
              )
              .join('')}
          </div>
          <div class="table-wrap desktop-table-only">
            <table>
              <thead><tr><th>Schedule</th><th>Field</th><th class="num">Amount / Value</th><th>Note</th></tr></thead>
              <tbody>${pack.manualFilingSheet
                .map(
                  row => `<tr><td><strong>${esc(row.schedule)}</strong></td><td>${esc(row.field)}</td><td class="num"><strong>${esc(row.amountOrValue)}</strong></td><td>${esc(row.note)}</td></tr>`
                )
                .join('')}</tbody>
            </table>
          </div>
        </div>
      </details>

      <details class="card accordion-card">
        <summary class="accordion-head">
          <span class="accordion-title">Ask ChatGPT or Claude to explain (optional)</span>
          <span class="accordion-meta">Opens external site</span>
        </summary>
        <div class="accordion-body">
          <p class="subtitle">All tax math is already done on your device. Nothing is sent unless you click below.</p>
          <pre class="prompt-box">${esc(pack.aiExplanationPrompt)}</pre>
          <div class="btn-row" style="margin-top:10px;">
            <button type="button" id="copy-prompt-btn" class="btn btn-secondary btn-sm">Copy prompt</button>
            <button type="button" id="open-claude-btn" class="btn btn-secondary btn-sm">Copy &amp; open Claude</button>
            <button type="button" id="open-chatgpt-btn" class="btn btn-secondary btn-sm">Copy &amp; open ChatGPT</button>
          </div>
        </div>
      </details>`;

    const dlItr = document.getElementById('download-itr-btn');
    if (dlItr && exportDraft) {
      dlItr.addEventListener('click', () => void validateAndDownloadITR(routing.form, exportDraft, dlItr as HTMLButtonElement));
    }
    document.getElementById('file-print-btn')?.addEventListener('click', () => window.print());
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
        announce('Clipboard blocked.');
      }
    });
    const openAiWithCopy = async (url: string, name: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(pack.aiExplanationPrompt);
        showToast(`Copied prompt — paste it in ${name}.`);
      } catch {
        showToast(`Opening ${name} — copy the prompt above and paste it.`);
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    };
    document.getElementById('open-claude-btn')?.addEventListener('click', () => void openAiWithCopy('https://claude.ai/new', 'Claude'));
    document.getElementById('open-chatgpt-btn')?.addEventListener('click', () => void openAiWithCopy('https://chatgpt.com/', 'ChatGPT'));
    bodySlot.querySelectorAll<HTMLInputElement>('[data-portal-tick]').forEach(cb => {
      cb.addEventListener('change', () => {
        cb.closest('.portal-step')?.classList.toggle('is-done', cb.checked);
      });
    });
  }

  // SCREEN 6: TOOLS
  if (currentStep === 'tools') {
    renderToolsPanel(comp, risk, routing);
  }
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

async function validateAndDownloadITR(form: ITRForm, draft: Record<string, unknown>, btn?: HTMLButtonElement): Promise<void> {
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
  try {
    let validate = compiledValidators.get(form);
    if (!validate) {
      const [{ default: AjvDraft04 }, resp] = await Promise.all([import('ajv-draft-04'), fetch(`./schemas/${schemaFile}`)]);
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
      return;
    }
    showExportErrors(form, (validate.errors ?? []) as AjvErrorLike[]);
  } catch (err) {
    showExportErrors(form, [{ message: err instanceof Error ? err.message : String(err) }]);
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
  const detailsEl = document.getElementById('sec-filing-details') as HTMLDetailsElement | null;
  if (detailsEl) detailsEl.open = true;
  box.hidden = false;
  box.innerHTML = `
    <div class="card" style="border-color:var(--danger-border); background:var(--danger-bg); margin-top:12px;">
      <h3 style="color:var(--danger);">${esc(form)} file needs a quick fix before download</h3>
      <p class="subtitle">Check your Name, PAN, PIN code, IFSC, or Account Number below and click Download again.</p>
      <ul class="plain-list" style="font-size:0.83rem;">
        ${errors.slice(0, 15).map(e => `<li><code>${esc(e.instancePath || '(root)')}</code> — ${esc(e.message || 'invalid')}</li>`).join('')}
      </ul>
    </div>`;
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

// File parsing & drawer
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
    .map(
      ({ result: f }, idx) => `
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
        <button type="button" class="btn btn-ghost btn-sm" data-remove-file="${idx}">Remove</button>
      </div>`
    )
    .join('');
}

function removeFileAt(idx: number): void {
  const rec = uploadedFiles[idx];
  if (!rec) return;
  state = rollbackFilePatch(state, rec.result.patch, rec.previousValues);
  uploadedFiles.splice(idx, 1);
  saveState();
  syncFormsFromState();
  renderFileDrawer();
  renderAll();
}

async function ingestSingleFile(file: File, password?: string): Promise<void> {
  if (currentStep === 'start') goToStep('numbers');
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
    return;
  }

  pendingPasswordFile = null;
  passwordBox.hidden = true;
  const existingIdx = uploadedFiles.findIndex(x => x.result.fileName === file.name);
  if (existingIdx >= 0) removeFileAt(existingIdx);
  const previousValues = snapshotPatchValues(state, res.patch);
  state = { ...state, ...res.patch };
  uploadedFiles = [...uploadedFiles, { result: res, previousValues }];
  syncSourcesFromState();
  saveState();
  syncFormsFromState();
  renderFileDrawer();
  renderAll();
  const filledCount = Object.keys(res.patch).length;
  showToast(
    filledCount > 0
      ? `Added ${file.name} locally (${filledCount} field${filledCount === 1 ? '' : 's'} auto-filled).`
      : `Opened ${file.name}, but couldn't auto-read its numbers — please type them below.`
  );
}

async function handleFiles(files: FileList | null): Promise<void> {
  if (!files || files.length === 0) return;
  for (const f of Array.from(files)) await ingestSingleFile(f);
}

// Event wiring
document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(btn => {
  btn.addEventListener('click', () => setViewMode((btn.dataset.mode as ViewMode) || 'simple'));
});
document.querySelectorAll<HTMLButtonElement>('[data-ca-step]').forEach(btn => {
  btn.addEventListener('click', () => goToStep((btn.dataset.caStep as StepId) || 'numbers'));
});
document.getElementById('ca-sample-btn')?.addEventListener('click', () => {
  state = { ...SAMPLE_COMPLEX };
  selectedSources.clear();
  syncSourcesFromState();
  saveState();
  syncFormsFromState();
  renderAll();
  showToast('Loaded complex sample case (₹24L salary + stocks + Binance).');
});

document.getElementById('brand-home-btn')?.addEventListener('click', () => goToStep(viewMode === 'ca' ? 'numbers' : 'start'));
document.getElementById('back-btn')?.addEventListener('click', () => goBack());
document.getElementById('nav-tools-btn')?.addEventListener('click', () => goToStep('tools'));

document.getElementById('start-upload-btn')?.addEventListener('click', () => fileInput.click());
document.getElementById('numbers-upload-btn')?.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => void handleFiles(fileInput.files));

// Drag-and-drop support (works on Start dropzone and anywhere on the page)
const startDropzone = document.getElementById('start-dropzone');
const dropOverlay = document.getElementById('drop-overlay');
let dragDepth = 0;

window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  dragDepth++;
  if (dropOverlay) dropOverlay.hidden = false;
  startDropzone?.classList.add('is-drag');
});
window.addEventListener('dragover', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    if (dropOverlay) dropOverlay.hidden = true;
    startDropzone?.classList.remove('is-drag');
  }
});
window.addEventListener('drop', e => {
  e.preventDefault();
  dragDepth = 0;
  if (dropOverlay) dropOverlay.hidden = true;
  startDropzone?.classList.remove('is-drag');
  if (e.dataTransfer?.files?.length) {
    void handleFiles(e.dataTransfer.files);
  }
});

document.getElementById('start-questions-btn')?.addEventListener('click', () => {
  state = { ...BLANK_INPUT, era: eraSelect.value as TaxEra };
  selectedSources.clear();
  uploadedFiles = [];
  renderFileDrawer();
  syncFormsFromState();
  goToStep('who');
});

document.getElementById('start-sample-btn')?.addEventListener('click', () => {
  state = { ...SAMPLE_COMPLEX };
  selectedSources.clear();
  syncSourcesFromState();
  saveState();
  syncFormsFromState();
  goToStep('result');
  showToast('Loaded sample case (₹24L salary + stocks + Binance crypto).');
});

document.getElementById('start-resume-btn')?.addEventListener('click', () => {
  state = loadPersistedState(localStorage);
  selectedSources.clear();
  syncSourcesFromState();
  syncFormsFromState();
  goToStep('result');
});

document.querySelectorAll<HTMLButtonElement>('[data-who]').forEach(btn => {
  btn.addEventListener('click', () => {
    const who = btn.dataset.who as TaxpayerInput['taxpayerType'];
    state = { ...state, taxpayerType: who };
    saveState();
    syncFormsFromState();
    if (who === 'firm_llp' || who === 'company' || who === 'trust_aop') {
      goToStep('numbers');
    } else {
      goToStep('sources');
    }
  });
});

document.querySelectorAll<HTMLButtonElement>('[data-source]').forEach(btn => {
  btn.addEventListener('click', () => {
    const src = btn.dataset.source || '';
    if (selectedSources.has(src)) {
      selectedSources.delete(src);
      if (src === 'freelance' && (state.businessMode === 'presumptive_44ad' || state.businessMode === 'presumptive_44ada')) {
        state.businessMode = 'none';
      }
      if (src === 'fno' && state.businessMode === 'regular_books') {
        state.businessMode = 'none';
      }
    } else {
      selectedSources.add(src);
      if (src === 'freelance') state.businessMode = 'presumptive_44ada';
      if (src === 'fno') state.businessMode = 'regular_books';
    }
    saveState();
    syncFormsFromState();
    updateSourceTogglesUI();
  });
});

document.getElementById('sources-next-btn')?.addEventListener('click', () => goToStep('numbers'));
document.getElementById('calc-tax-btn')?.addEventListener('click', () => {
  readStateFromForms();
  goToStep('result');
});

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

for (const formEl of [taxForm, filingForm]) {
  formEl.addEventListener('input', () => {
    readStateFromForms();
    updateInrHints();
    renderAll();
  });
  formEl.addEventListener('change', () => {
    readStateFromForms();
    updateInrHints();
    renderAll();
  });
}
langSelect?.addEventListener('change', () => {
  const next = (langSelect.value as LangCode) || 'en';
  if (next in COPY) {
    currentLang = next;
    try {
      localStorage.setItem(LANG_KEY, currentLang);
    } catch {
      // Ignore
    }
    applyLanguage();
    renderAll();
  }
});

eraSelect.addEventListener('change', () => {
  state = { ...state, era: eraSelect.value as TaxEra };
  saveState();
  renderAll();
});

// Privacy modal
const privacyDialog = document.getElementById('privacy-dialog') as HTMLDialogElement | null;
const openPrivacy = (): void => {
  if (privacyDialog && typeof privacyDialog.showModal === 'function') privacyDialog.showModal();
};
document.getElementById('privacy-btn')?.addEventListener('click', openPrivacy);
document.getElementById('mobile-privacy-link')?.addEventListener('click', openPrivacy);
document.getElementById('privacy-close-btn')?.addEventListener('click', () => privacyDialog?.close());
document.getElementById('privacy-done-btn')?.addEventListener('click', () => privacyDialog?.close());
document.getElementById('clear-all-storage-btn')?.addEventListener('click', () => {
  try {
    [STORAGE_KEY, LEGACY_STORAGE_KEY, NOTICE_CASES_KEY, SNAPSHOTS_KEY, STARTED_KEY, MODE_KEY, LANG_KEY].forEach(k =>
      localStorage.removeItem(k)
    );
  } catch {
    // Ignore
  }
  state = { ...BLANK_INPUT };
  selectedSources.clear();
  noticeCases = [];
  snapshots = [];
  uploadedFiles = [];
  syncFormsFromState();
  renderFileDrawer();
  privacyDialog?.close();
  goToStep('start');
  showToast('Cleared all saved browser data.');
});

syncSourcesFromState();
syncFormsFromState();
applyLanguage();
document.body.classList.toggle('mode-ca', viewMode === 'ca');
document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(btn => {
  const active = btn.dataset.mode === viewMode;
  btn.classList.toggle('is-active', active);
  btn.setAttribute('aria-pressed', String(active));
});
goToStep(viewMode === 'ca' ? 'numbers' : 'start');

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
