import type { TaxpayerInput } from '../../rules/types';

export type DocumentKind =
  | 'bank_statement'
  | 'cas_statement'
  | 'form16'
  | 'form26as_or_ais'
  | 'donation_80g'
  | 'rent_agreement'
  | 'ais_or_prefill_json'
  | 'broker_or_crypto_sheet'
  | 'unknown';

export interface DocumentExtraction {
  detectedType: DocumentKind;
  patch: Partial<TaxpayerInput>;
  extractedNotes: string[];
  warnings: string[];
}

const METRO_CITIES_2026 = [
  'mumbai',
  'delhi',
  'new delhi',
  'kolkata',
  'chennai',
  'bengaluru',
  'bangalore',
  'hyderabad',
  'pune',
  'ahmedabad',
];

function num(v: string | number | undefined): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (!v) return 0;
  const cleaned = String(v).replace(/[₹,\s]/g, '').replace(/\/-$/, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function sumMatches(text: string, re: RegExp): number {
  let total = 0;
  for (const m of text.matchAll(re)) {
    total += num(m[1]);
  }
  return Math.round(total);
}

function firstMatch(text: string, re: RegExp): number {
  const m = text.match(re);
  return m ? Math.round(num(m[1])) : 0;
}

export function classifyDocumentText(rawText: string, fileName: string): DocumentKind {
  const t = `${fileName} ${rawText}`.toLowerCase();
  if (/form\s*16\b|part\s*b.*annexure|section\s*192\b|gross\s+salary.*17\(1\)/i.test(t)) return 'form16';
  if (/form\s*26as|annual\s+information\s+statement|\bais\b|\btis\b|form\s*16a|traces/i.test(t)) return 'form26as_or_ais';
  if (/consolidated\s+account\s+statement|\bcams\b|\bkfintech\b|\bnsdl\s+cas\b|elss|folio\s+no/i.test(t)) return 'cas_statement';
  if (/80g\b|donation\s+receipt|charitable\s+trust|form\s*10be|urn\s*[:#]/i.test(t)) return 'donation_80g';
  if (/rent\s+agreement|leave\s+and\s+licen[cs]e|rent\s+receipt|landlord|lessor|lessee|monthly\s+rent/i.test(t)) return 'rent_agreement';
  if (/statement\s+of\s+account|opening\s+balance|closing\s+balance|ifsc|savings\s+interest|int\.?\s*pd|neft|imps|upi/i.test(t)) return 'bank_statement';
  return 'unknown';
}

export function extractFromDocumentText(rawText: string, fileName: string): DocumentExtraction {
  const kind = classifyDocumentText(rawText, fileName);
  const patch: Partial<TaxpayerInput> = {};
  const notes: string[] = [];
  const warnings: string[] = [];

  const panMatches = [...rawText.matchAll(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/g)].map(m => m[1]);
  if (panMatches.length > 0 && kind !== 'donation_80g' && kind !== 'rent_agreement') {
    patch.pan = panMatches[0];
    notes.push(`PAN: ${panMatches[0]}`);
  }

  if (kind === 'form16') {
    const grossSalary = firstMatch(rawText, /(?:gross\s+salary|total\s+gross\s+salary|salary\s+as\s+per\s+provisions)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);
    const hra = firstMatch(rawText, /(?:house\s+rent\s+allowance|10\(13a\)|hra\s+exemption)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);
    const sec80c = firstMatch(rawText, /(?:section\s*80c\b|section\s*123\b)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);
    const sec80d = firstMatch(rawText, /(?:section\s*80d\b|section\s*126\b)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);
    const empNps = firstMatch(rawText, /(?:80ccd\(2\)|employer\s+nps|section\s*124)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);
    const tds = firstMatch(rawText, /(?:total\s+tax\s+deducted|tds\s+deducted|tax\s+deposited)[^\d]{0,50}([\d,]+(?:\.\d{1,2})?)/i);

    if (grossSalary > 0) { patch.grossSalary = grossSalary; notes.push(`Gross Salary: ₹${grossSalary.toLocaleString('en-IN')}`); }
    if (hra > 0) { patch.hraExemption = hra; notes.push(`HRA 10(13A): ₹${hra.toLocaleString('en-IN')}`); }
    if (sec80c > 0) { patch.sec80C_123 = sec80c; notes.push(`80C/123: ₹${sec80c.toLocaleString('en-IN')}`); }
    if (sec80d > 0) { patch.sec80D_126_self = sec80d; notes.push(`80D/126: ₹${sec80d.toLocaleString('en-IN')}`); }
    if (empNps > 0) { patch.sec80CCD2_employerNps = empNps; notes.push(`Employer NPS 80CCD(2): ₹${empNps.toLocaleString('en-IN')}`); }
    if (tds > 0) { patch.tdsTotal = tds; notes.push(`Form 16 TDS: ₹${tds.toLocaleString('en-IN')}`); }
  } else if (kind === 'form26as_or_ais') {
    const aisSalary = firstMatch(rawText, /(?:salary|192\b)[^\d]{0,45}([\d,]+(?:\.\d{1,2})?)/i);
    const aisInterest = sumMatches(rawText, /(?:interest\s+(?:from|on)\s+(?:savings|deposit|fd|bank)|194a\b)[^\d]{0,40}([\d,]+(?:\.\d{1,2})?)/gi);
    const aisDividends = sumMatches(rawText, /(?:dividend|194\b)[^\d]{0,40}([\d,]+(?:\.\d{1,2})?)/gi);
    const totalTds = firstMatch(rawText, /(?:total\s+tds|total\s+tax\s+deducted|total\s+tax\s+deposited)[^\d]{0,45}([\d,]+(?:\.\d{1,2})?)/i);
    const vdaTds = sumMatches(rawText, /(?:194s\b|virtual\s+digital\s+asset\s+tds)[^\d]{0,40}([\d,]+(?:\.\d{1,2})?)/gi);

    if (aisSalary > 0) { patch.aisSalary = aisSalary; notes.push(`AIS/26AS Salary: ₹${aisSalary.toLocaleString('en-IN')}`); }
    if (aisInterest > 0) { patch.aisInterest = aisInterest; notes.push(`AIS/26AS Interest: ₹${aisInterest.toLocaleString('en-IN')}`); }
    if (aisDividends > 0) { patch.aisDividends = aisDividends; notes.push(`AIS/26AS Dividends: ₹${aisDividends.toLocaleString('en-IN')}`); }
    if (totalTds > 0) { patch.form26asTds = totalTds; notes.push(`Form 26AS Total TDS: ₹${totalTds.toLocaleString('en-IN')}`); }
    if (vdaTds > 0) { patch.vdaTds194S = vdaTds; notes.push(`Sec 194S Crypto TDS: ₹${vdaTds.toLocaleString('en-IN')}`); }
  } else if (kind === 'bank_statement') {
    const savingsInt = sumMatches(rawText, /(?:savings?\s+(?:bank\s+)?interest|int\.?\s*pd|interest\s+credited|sb\s+interest)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);
    const fdInt = sumMatches(rawText, /(?:fd\s+interest|term\s+deposit\s+interest|td\s+int)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);
    const divInt = sumMatches(rawText, /(?:dividend|ach\s+cr.*div|cms.*div)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);
    const totalInterest = savingsInt + fdInt;
    if (totalInterest > 0) {
      patch.otherSourcesInterest = totalInterest;
      notes.push(`Bank Interest (Savings ₹${savingsInt.toLocaleString('en-IN')} + FD ₹${fdInt.toLocaleString('en-IN')}) = ₹${totalInterest.toLocaleString('en-IN')}`);
    }
    if (divInt > 0) {
      patch.dividends = divInt;
      notes.push(`Bank Dividend Credits: ₹${divInt.toLocaleString('en-IN')}`);
    }
    // Check SFT > ₹10L high-value cash/FD deposit signal
    const bigCash = /(?:cash\s+deposit|fd\s+booked|fixed\s+deposit)[^\d]{0,35}([\d,]{7,})/i.exec(rawText);
    if (bigCash && num(bigCash[1]) >= 1_000_000) {
      patch.highValueTxnFlag = true;
      warnings.push(`High-value deposit (₹${num(bigCash[1]).toLocaleString('en-IN')}) detected — likely reported in AIS SFT.`);
    }
  } else if (kind === 'cas_statement') {
    const ltcg = sumMatches(rawText, /(?:long[\s-]*term\s+capital\s+gain|ltcg)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);
    const stcg = sumMatches(rawText, /(?:short[\s-]*term\s+capital\s+gain|stcg)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);
    const elss = sumMatches(rawText, /(?:elss|tax\s+saver\s+fund)[^\d]{0,55}(?:purchase|sip|invested|amount)[^\d]{0,25}([\d,]+(?:\.\d{1,2})?)/gi);
    const mfDiv = sumMatches(rawText, /(?:idcw|dividend\s+payout)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/gi);

    if (ltcg > 0) { patch.ltcg112A = ltcg; notes.push(`CAS Equity LTCG (112A): ₹${ltcg.toLocaleString('en-IN')}`); }
    if (stcg > 0) { patch.stcg111A = stcg; notes.push(`CAS Equity STCG (111A): ₹${stcg.toLocaleString('en-IN')}`); }
    if (elss > 0) { patch.sec80C_123 = elss; notes.push(`CAS ELSS (80C/123): ₹${elss.toLocaleString('en-IN')}`); }
    if (mfDiv > 0) { patch.dividends = mfDiv; notes.push(`CAS MF Dividends: ₹${mfDiv.toLocaleString('en-IN')}`); }
  } else if (kind === 'donation_80g') {
    const amount = firstMatch(rawText, /(?:amount(?:\s+received)?|donation\s+(?:amount|of)|received\s+(?:a\s+sum\s+of|rs\.?|inr))[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/i);
    const doneePan = panMatches[0];
    const is100 = /100%|pm\s+cares|national\s+defence\s+fund|pm\s+national\s+relief/i.test(rawText);
    const eligible = is100 ? amount : Math.round(amount * 0.5);
    if (eligible > 0) {
      patch.sec80G_donations = eligible;
      notes.push(`80G Donation: ₹${amount.toLocaleString('en-IN')} (${is100 ? '100%' : '50%'} eligible = ₹${eligible.toLocaleString('en-IN')})${doneePan ? ` · Donee PAN: ${doneePan}` : ''}`);
    }
    if (!doneePan) {
      warnings.push('Donee PAN not found on receipt — Schedule 80G requires Donee PAN and Form 10BE ARN.');
    }
  } else if (kind === 'rent_agreement') {
    const monthly = firstMatch(rawText, /(?:monthly\s+rent|rent\s+per\s+month|rent\s+of\s+rs\.?)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/i);
    const annualExplicit = firstMatch(rawText, /(?:annual\s+rent|total\s+rent\s+paid)[^\d]{0,35}([\d,]+(?:\.\d{1,2})?)/i);
    const annualRent = annualExplicit > 0 ? annualExplicit : monthly * 12;
    const cityMatch = METRO_CITIES_2026.find(c => rawText.toLowerCase().includes(c));
    const landlordPan = panMatches[0];

    if (annualRent > 0) {
      // Conservative HRA estimate (user can refine with Basic+DA in form)
      patch.hraExemption = annualRent;
      notes.push(
        `Rent: ₹${annualRent.toLocaleString('en-IN')}/yr` +
        (monthly > 0 ? ` (₹${monthly.toLocaleString('en-IN')}/mo)` : '') +
        (cityMatch ? ` · Metro 50% city (${cityMatch})` : ' · Non-Metro 40%') +
        (landlordPan ? ` · Landlord PAN: ${landlordPan}` : '')
      );
      if (annualRent > 100_000 && !landlordPan) {
        warnings.push('Annual rent exceeds ₹1,00,000 but Landlord PAN was not detected — mandatory on Form 124 (formerly Form 12BB).');
      }
    }
  }

  if (notes.length === 0 && warnings.length === 0) {
    warnings.push(`Classified as "${kind}", but no numeric tax figures matched cleanly in ${fileName}.`);
  }

  return { detectedType: kind, patch, extractedNotes: notes, warnings };
}
