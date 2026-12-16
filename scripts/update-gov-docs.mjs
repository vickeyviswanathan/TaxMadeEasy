#!/usr/bin/env node
/**
 * update-gov-docs.mjs — post-Budget schema update pipeline (manual, offline input).
 *
 * Usage:
 *   1. Download the newly published CBDT ITR JSON schemas (and validation PDFs)
 *      from incometax.gov.in into a staging folder, e.g. C:\cbdt\AY2027\
 *   2. npm run update:rules -- C:\cbdt\AY2027
 *
 * The script copies new files to gov_docs/incoming/, diffs each JSON schema
 * against the vendored counterpart in gov_docs/schemas/, and writes
 * gov_docs/incoming/REVIEW_CHECKLIST.md. It NEVER modifies gov_docs/schemas/
 * or gov_docs/validation_pdfs/ — a human reviews the checklist, verifies
 * affected rules in src/rules/registry.ts + src/rules/yearRules.ts, then
 * promotes files deliberately.
 */
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const VENDORED_DIR = join(ROOT, 'gov_docs', 'schemas');
const INCOMING_DIR = join(ROOT, 'gov_docs', 'incoming');

const srcDir = process.argv[2];
if (!srcDir || srcDir === '--help' || srcDir === '-h') {
  console.log('Usage: node scripts/update-gov-docs.mjs <staging-dir-with-new-schemas>');
  console.log('Copies new schemas to gov_docs/incoming/, diffs vs vendored, writes REVIEW_CHECKLIST.md.');
  process.exit(srcDir ? 0 : 1);
}
if (!existsSync(srcDir)) {
  console.error(`Staging directory not found: ${srcDir}`);
  process.exit(1);
}
mkdirSync(INCOMING_DIR, { recursive: true });

/** Flatten a schema into path->type map for structural diffing. */
function flatten(node, prefix, out) {
  if (node === null || typeof node !== 'object') {
    if (prefix) out[prefix] = typeof node;
    return;
  }
  if (Array.isArray(node)) {
    if (prefix) out[prefix] = `array(${node.length})`;
    return;
  }
  if ('type' in node) out[prefix] = String(node.type);
  for (const [k, v] of Object.entries(node)) {
    if (k === 'description' || k === 'title') continue; // prose churn is not a structural change
    flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
}

function diffSchemas(oldJson, newJson) {
  const a = {}, b = {};
  flatten(oldJson, '', a);
  flatten(newJson, '', b);
  const added = Object.keys(b).filter((k) => !(k in a));
  const removed = Object.keys(a).filter((k) => !(k in b));
  const changed = Object.keys(b).filter((k) => k in a && a[k] !== b[k]);
  return { added, removed, changed };
}

const files = readdirSync(srcDir).filter((f) => f.endsWith('.json'));
if (files.length === 0) {
  console.error('No JSON schemas found in staging directory.');
  process.exit(1);
}

const sections = [];
let anyStructural = false;
for (const f of files) {
  const incomingPath = join(srcDir, f);
  copyFileSync(incomingPath, join(INCOMING_DIR, f));
  const vendoredPath = join(VENDORED_DIR, f);
  if (!existsSync(vendoredPath)) {
    sections.push(`## ${f}\n**NEW form version** — no vendored counterpart. Full human review required.\n`);
    anyStructural = true;
    continue;
  }
  let oldJson, newJson;
  try {
    oldJson = JSON.parse(readFileSync(vendoredPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    sections.push(`## ${f}\n**ERROR**: vendored schema is invalid JSON: ${e.message}\n`);
    continue;
  }
  try {
    newJson = JSON.parse(readFileSync(incomingPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    sections.push(`## ${f}\n**ERROR**: incoming schema is invalid JSON: ${e.message}\n`);
    continue;
  }
  const { added, removed, changed } = diffSchemas(oldJson, newJson);
  if (added.length + removed.length + changed.length === 0) {
    sections.push(`## ${f}\nNo structural change (descriptions aside).\n`);
    continue;
  }
  anyStructural = true;
  const fmt = (list, arrow) => list.map((k) => `- \`${k}\` ${arrow}`).join('\n') || '- (none)';
  sections.push(
    `## ${f}\n**Structural deltas: ${added.length} added, ${removed.length} removed, ${changed.length} type-changed**\n\nAdded:\n${fmt(added, '')}\n\nRemoved:\n${fmt(removed, '')}\n\nType-changed:\n${changed.map((k) => `- \`${k}\`: ${flatten(oldJson,'',{})[k] ?? '?'} → ${flatten(newJson,'',{})[k] ?? '?'}`).join('\n') || '- (none)'}\n`,
  );
}

const checklist = `# Schema Update Review Checklist (generated ${new Date().toISOString()})

Source staging dir: ${srcDir}

${anyStructural
    ? '**Structural changes detected.** For each delta below:\n1. Re-verify any \`TAX_RULES_REGISTRY\` rule (\`rule_id\` in src/rules/registry.ts) touching the affected ITR forms/schedules.\n2. Re-verify the affected slabs/caps/rates in \`src/rules/yearRules.ts\` (src/rules/yearRules.ts) against the new CBDT Validation Rules PDF.\n3. Update affected builders under \`src/engine/builders/\` and their schema-validation tests.\n4. Only then promote files from \`gov_docs/incoming/\` into \`gov_docs/schemas/\`.'
    : 'No structural changes — likely only a form-version bump. Verify version/date fields and re-run `npm test`.'}

${sections.join('\n')}
`;
writeFileSync(join(INCOMING_DIR, 'REVIEW_CHECKLIST.md'), checklist);
console.log(`Processed ${files.length} schema(s). Structural changes: ${anyStructural}`);
console.log(`Review: ${join(INCOMING_DIR, 'REVIEW_CHECKLIST.md')}`);
