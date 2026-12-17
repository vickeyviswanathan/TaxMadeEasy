import * as XLSX from 'xlsx';
import { DEFAULT_INPUT } from '../../rules/defaultInput';
import type { TaxpayerInput } from '../../rules/types';
import { extractFromDocumentText, type DocumentKind } from './documentExtractors';
import { extractTextFromImageFile, extractTextFromPdfBuffer, PdfPasswordRequiredError } from './pdfOcr';

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB client-side guard
const ALLOWED_INPUT_KEYS = new Set(Object.keys(DEFAULT_INPUT));

function pickAllowedTaxpayerFields(raw: unknown): Partial<TaxpayerInput> {
  const safe: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return safe;
  const defaults = DEFAULT_INPUT as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_INPUT_KEYS.has(k) || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const expected = defaults[k];
    if (expected === undefined || v === null || v === undefined || typeof v === typeof expected) {
      safe[k] = v;
    }
  }
  return safe as Partial<TaxpayerInput>;
}

export interface ParsedImportResult {
  fileName: string;
  detectedType: DocumentKind;
  patch: Partial<TaxpayerInput>;
  extractedNotes: string[];
  warnings: string[];
  usedOcr?: boolean;
  needsPassword?: boolean;
  incorrectPassword?: boolean;
}

function toNumber(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[₹,\s]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function parseAisOrPrefillJson(rawText: string, fileName: string): ParsedImportResult {
  const patch: Partial<TaxpayerInput> = {};
  const notes: string[] = [];
  const warnings: string[] = [];

  try {
    const data = JSON.parse(rawText);
    const flatStr = JSON.stringify(data);

    const panMatch = flatStr.match(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/);
    if (panMatch) {
      patch.pan = panMatch[1];
      notes.push(`Detected PAN: ${panMatch[1]}`);
    }

    if (typeof data.grossSalary === 'number') {
      Object.assign(patch, pickAllowedTaxpayerFields(data));
      notes.push('Loaded structured TaxpayerInput JSON backup.');
      return { fileName, detectedType: 'ais_or_prefill_json', patch, extractedNotes: notes, warnings };
    }

    const itr1 = data?.ITR?.ITR1;
    if (itr1) {
      const inc = itr1.ITR1_IncomeDeductions || {};
      const taxPaid = itr1.TaxPaid?.TaxesPaid || {};
      const pi = itr1.PersonalInfo || {};
      if (pi.PAN) patch.pan = pi.PAN;
      if (pi.AssesseeName?.FirstName || pi.AssesseeName?.SurNameOrOrgName) {
        patch.fullName = [pi.AssesseeName.FirstName, pi.AssesseeName.SurNameOrOrgName].filter(Boolean).join(' ');
      }
      if (inc.GrossSalary) {
        patch.grossSalary = toNumber(inc.GrossSalary);
        patch.aisSalary = patch.grossSalary;
        notes.push(`ITR Pre-fill Gross Salary: ₹${patch.grossSalary.toLocaleString('en-IN')}`);
      }
      if (inc.IncomeOthSrc) {
        patch.otherSourcesInterest = toNumber(inc.IncomeOthSrc);
        patch.aisInterest = patch.otherSourcesInterest;
        notes.push(`ITR Pre-fill Other Sources: ₹${patch.otherSourcesInterest.toLocaleString('en-IN')}`);
      }
      if (taxPaid.TDS) {
        patch.tdsTotal = toNumber(taxPaid.TDS);
        patch.form26asTds = patch.tdsTotal;
        notes.push(`ITR Pre-fill TDS: ₹${patch.tdsTotal.toLocaleString('en-IN')}`);
      }
      return { fileName, detectedType: 'ais_or_prefill_json', patch, extractedNotes: notes, warnings };
    }

    const entries: Array<Record<string, unknown>> = Array.isArray(data)
      ? data
      : Array.isArray(data?.aisData)
        ? data.aisData
        : Array.isArray(data?.information)
          ? data.information
          : Array.isArray(data?.entries)
            ? data.entries
            : [];

    let aisSalary = 0;
    let aisInterest = 0;
    let aisDividends = 0;
    let aisCG = 0;
    let tds = 0;

    for (const row of entries) {
      const label = String(row.category || row.infoCategory || row.description || row.type || '').toLowerCase();
      const amount = toNumber(row.amount ?? row.reportedValue ?? row.value ?? row.grossAmount ?? 0);
      const rowTds = toNumber(row.tds ?? row.taxDeducted ?? 0);
      if (rowTds > 0) tds += rowTds;
      if (/salary|192/.test(label)) aisSalary += amount;
      else if (/interest|194a|savings|deposit/.test(label)) aisInterest += amount;
      else if (/dividend|194\b/.test(label)) aisDividends += amount;
      else if (/capital gain|sale of securities|mutual fund|equity/.test(label)) aisCG += amount;
    }

    if (aisSalary > 0) { patch.aisSalary = aisSalary; notes.push(`AIS Salary: ₹${aisSalary.toLocaleString('en-IN')}`); }
    if (aisInterest > 0) { patch.aisInterest = aisInterest; notes.push(`AIS Interest: ₹${aisInterest.toLocaleString('en-IN')}`); }
    if (aisDividends > 0) { patch.aisDividends = aisDividends; notes.push(`AIS Dividends: ₹${aisDividends.toLocaleString('en-IN')}`); }
    if (aisCG > 0) { patch.aisCapitalGains = aisCG; notes.push(`AIS Capital Gains: ₹${aisCG.toLocaleString('en-IN')}`); }
    if (tds > 0) { patch.form26asTds = tds; notes.push(`AIS/26AS TDS: ₹${tds.toLocaleString('en-IN')}`); }

    if (notes.length === 0) {
      warnings.push('JSON parsed, but no standard AIS/ITR Pre-fill fields were recognized.');
    }
  } catch (err) {
    warnings.push(`Invalid JSON in ${fileName}: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { fileName, detectedType: 'ais_or_prefill_json', patch, extractedNotes: notes, warnings };
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer, fileName: string): ParsedImportResult {
  const patch: Partial<TaxpayerInput> = {};
  const notes: string[] = [];
  const warnings: string[] = [];

  try {
    const wb = XLSX.read(buffer, { type: 'array' });
    let stcg = 0;
    let ltcg = 0;
    let foTurnover = 0;
    let foProfit = 0;
    let intraday = 0;
    let vdaGain = 0;
    let vdaLoss = 0;
    let vdaTds = 0;
    let bankInterest = 0;
    let bankDividends = 0;
    let looksLikeBankStmt = false;

    for (const sheetName of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '' });
      for (const row of rows) {
        const lowerKeys = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.toLowerCase().trim(), v]));
        const narration = String(
          lowerKeys['narration'] || lowerKeys['description'] || lowerKeys['particulars'] || lowerKeys['remarks'] || ''
        ).toLowerCase();
        const credit = toNumber(lowerKeys['credit'] ?? lowerKeys['deposit'] ?? lowerKeys['cr'] ?? lowerKeys['deposit amt.'] ?? 0);

        if (narration && credit > 0) {
          looksLikeBankStmt = true;
          if (/int\.?\s*pd|interest|sb\s*int|fd\s*int/.test(narration)) bankInterest += credit;
          else if (/dividend|ach.*div|cms.*div/.test(narration)) bankDividends += credit;
          continue;
        }

        const typeText = String(
          lowerKeys['type'] || lowerKeys['segment'] || lowerKeys['asset'] || lowerKeys['category'] || sheetName
        ).toLowerCase();
        const pnl = toNumber(
          lowerKeys['pnl'] ?? lowerKeys['p&l'] ?? lowerKeys['profit/loss'] ?? lowerKeys['gain'] ?? lowerKeys['realized p&l'] ?? lowerKeys['net gain'] ?? 0
        );
        const tds = toNumber(lowerKeys['tds'] ?? lowerKeys['tds 194s'] ?? 0);

        if (/crypto|vda|usdt|btc|eth|sol|binance|coindcx|wazirx/.test(typeText)) {
          if (pnl > 0) vdaGain += pnl;
          else if (pnl < 0) vdaLoss += Math.abs(pnl);
          if (tds > 0) vdaTds += tds;
          if (/binance|bybit|coinbase|kraken|okx/.test(typeText)) patch.usesForeignCryptoExchange = true;
        } else if (/f&o|futures|options|derivative/.test(typeText)) {
          foProfit += pnl;
          foTurnover += Math.abs(pnl);
        } else if (/intraday|speculative/.test(typeText)) {
          intraday += pnl;
        } else if (/ltcg|long.?term/.test(typeText)) {
          ltcg += pnl;
        } else if (/stcg|short.?term/.test(typeText)) {
          stcg += pnl;
        }
      }
    }

    if (bankInterest > 0) { patch.otherSourcesInterest = Math.round(bankInterest); notes.push(`Bank Statement Interest: ₹${patch.otherSourcesInterest.toLocaleString('en-IN')}`); }
    if (bankDividends > 0) { patch.dividends = Math.round(bankDividends); notes.push(`Bank Statement Dividends: ₹${patch.dividends.toLocaleString('en-IN')}`); }
    if (stcg > 0) { patch.stcg111A = Math.round(stcg); notes.push(`Broker STCG (111A): ₹${patch.stcg111A.toLocaleString('en-IN')}`); }
    if (ltcg > 0) { patch.ltcg112A = Math.round(ltcg); notes.push(`Broker LTCG (112A): ₹${patch.ltcg112A.toLocaleString('en-IN')}`); }
    if (foTurnover > 0 || foProfit !== 0) {
      patch.foTurnover = Math.round(foTurnover);
      patch.foNetProfit = Math.round(foProfit);
      notes.push(`F&O Turnover: ₹${patch.foTurnover.toLocaleString('en-IN')}, Net P&L: ₹${patch.foNetProfit.toLocaleString('en-IN')}`);
    }
    if (intraday !== 0) { patch.intradayProfit = Math.round(intraday); notes.push(`Intraday P&L: ₹${patch.intradayProfit.toLocaleString('en-IN')}`); }
    if (vdaGain > 0 || vdaLoss > 0) {
      patch.vdaNetGain = Math.round(vdaGain);
      patch.vdaLoss = Math.round(vdaLoss);
      if (vdaTds > 0) patch.vdaTds194S = Math.round(vdaTds);
      notes.push(`Crypto VDA Gain: ₹${patch.vdaNetGain.toLocaleString('en-IN')}, Disallowed Loss: ₹${patch.vdaLoss.toLocaleString('en-IN')}`);
    }
    if (notes.length === 0) {
      warnings.push(`Read ${wb.SheetNames.length} sheet(s) in ${fileName}, but could not auto-detect Bank Narration/Credit or Broker Segment/P&L columns.`);
    }

    return {
      fileName,
      detectedType: looksLikeBankStmt ? 'bank_statement' : 'broker_or_crypto_sheet',
      patch,
      extractedNotes: notes,
      warnings,
    };
  } catch (err) {
    warnings.push(`Could not parse spreadsheet ${fileName}: ${err instanceof Error ? err.message : String(err)}`);
    return { fileName, detectedType: 'broker_or_crypto_sheet', patch, extractedNotes: notes, warnings };
  }
}

export function parseFormText(rawText: string, fileName: string): ParsedImportResult {
  const res = extractFromDocumentText(rawText, fileName);
  return { fileName, ...res };
}

export async function parseLocalFile(
  file: File,
  options?: { password?: string; onProgress?: (msg: string) => void }
): Promise<ParsedImportResult> {
  if (file.size > MAX_FILE_BYTES) {
    return {
      fileName: file.name,
      detectedType: 'unknown',
      patch: {},
      extractedNotes: [],
      warnings: ['File is larger than 15 MB. Please upload a smaller PDF, CSV, or spreadsheet.'],
    };
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    return parseAisOrPrefillJson(await file.text(), file.name);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    return parseSpreadsheetBuffer(await file.arrayBuffer(), file.name);
  }
  if (lower.endsWith('.pdf')) {
    try {
      const extracted = await extractTextFromPdfBuffer(await file.arrayBuffer(), options?.password, options?.onProgress);
      const res = extractFromDocumentText(extracted.text, file.name);
      return { fileName: file.name, ...res, usedOcr: extracted.usedOcr };
    } catch (err) {
      if (err instanceof PdfPasswordRequiredError) {
        return {
          fileName: file.name,
          detectedType: 'unknown',
          patch: {},
          extractedNotes: [],
          warnings: [err.message],
          needsPassword: true,
          incorrectPassword: err.incorrectPassword,
        };
      }
      return {
        fileName: file.name,
        detectedType: 'unknown',
        patch: {},
        extractedNotes: [],
        warnings: [`PDF read error: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
  }
  if (/\.(png|jpe?g|webp|bmp)$/i.test(lower)) {
    const extracted = await extractTextFromImageFile(file, options?.onProgress);
    const res = extractFromDocumentText(extracted.text, file.name);
    return { fileName: file.name, ...res, usedOcr: true };
  }
  return parseFormText(await file.text(), file.name);
}
