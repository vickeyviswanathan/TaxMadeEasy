#!/usr/bin/env node
/**
 * Checks the official Income Tax Department portal for newer ITR 1–7 JSON schema
 * versions compared to vendored files in gov_docs/schemas/.
 * Read-only, zero dependencies, never modifies gov_docs/ or live tax math.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_DIR = path.join(ROOT, 'gov_docs', 'schemas');

const CANDIDATE_URLS = [
  'https://www.incometax.gov.in/iec/foportal/downloads/income-tax-returns',
  'https://www.incometax.gov.in/iec/foportal/downloads',
];

function listVendoredSchemas() {
  if (!fs.existsSync(SCHEMA_DIR)) return new Map();
  const map = new Map();
  for (const name of fs.readdirSync(SCHEMA_DIR)) {
    const m = name.match(/^(ITR-[1-7])_(\d{4})_Main_V([\d.]+)\.json$/i);
    if (m) {
      map.set(m[1].toUpperCase(), { file: name, year: Number(m[2]), version: m[3] });
    }
  }
  return map;
}

function compareSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'TaxMadeEasy-SchemaWatcher/1.0 (+https://github.com/vickeyviswanathan/TaxMadeEasy)',
        Accept: 'text/html,application/json,*/*',
      },
    });
    if (!res.ok) return { ok: false, status: res.status, text: '' };
    return { ok: true, status: res.status, text: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function writeGhOutput(key, value) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (!outPath) return;
  fs.appendFileSync(outPath, `${key}=${value}\n`, 'utf8');
}

async function main() {
  const vendored = listVendoredSchemas();
  console.log('Vendored CBDT schemas:');
  for (const [form, info] of [...vendored.entries()].sort()) {
    console.log(`  - ${form}: ${info.file}`);
  }

  const discovered = new Map();
  let fetchedAny = false;

  for (const url of CANDIDATE_URLS) {
    const res = await fetchText(url);
    if (!res.ok) {
      console.log(`Check skipped for ${url}: HTTP ${res.status || 'timeout'}${res.error ? ` (${res.error})` : ''}`);
      continue;
    }
    fetchedAny = true;
    const matches = res.text.matchAll(/(ITR-[1-7])[_-](\d{4})[_-](?:Main[_-])?V([\d.]+)\.(?:json|zip)/gi);
    for (const m of matches) {
      const form = m[1].toUpperCase();
      const year = Number(m[2]);
      const version = m[3];
      const prev = discovered.get(form);
      if (!prev || year > prev.year || (year === prev.year && compareSemver(version, prev.version) > 0)) {
        discovered.set(form, { file: m[0], year, version, source: url });
      }
    }
  }

  const updates = [];
  for (const [form, remote] of [...discovered.entries()].sort()) {
    const local = vendored.get(form);
    if (
      !local ||
      remote.year > local.year ||
      (remote.year === local.year && compareSemver(remote.version, local.version) > 0)
    ) {
      updates.push({
        form,
        local: local ? local.file : '(none)',
        remote: remote.file,
        source: remote.source,
      });
    }
  }

  if (updates.length > 0) {
    console.log('\nNewer CBDT schemas detected:');
    for (const u of updates) {
      console.log(`  * ${u.form}: ${u.local} -> ${u.remote}`);
    }
    const summaryLines = [
      'Newer official CBDT ITR schema version(s) detected on `incometax.gov.in`:',
      '',
      ...updates.map(u => `- **${u.form}**: \`${u.local}\` → \`${u.remote}\` (${u.source})`),
      '',
      '### Next Steps (2-minute safe update)',
      '1. Download the updated schema `.json` file(s) from `incometax.gov.in`.',
      '2. Run `npm run update:rules -- <staging-dir>` to generate `gov_docs/incoming/REVIEW_CHECKLIST.md`.',
      '3. Update `src/rules/yearRules.ts` / builders if needed, run `npm test`, and push to `main`.',
    ];
    fs.writeFileSync(path.join(ROOT, 'cbdt_update_report.md'), summaryLines.join('\n') + '\n', 'utf8');
    writeGhOutput('updates_found', 'true');
  } else {
    console.log(
      fetchedAny
        ? '\nAll vendored CBDT schemas match the latest detected versions (no newer schema found).'
        : '\nCould not reach incometax.gov.in from this runner; no changes detected.'
    );
    writeGhOutput('updates_found', 'false');
  }
}

await main();
