# India Tax Intelligence — Local CA Workbench

A 100% browser-local Indian income-tax workbench for AY 2026–27. **Zero uploads, zero accounts, no server** — every document is parsed, every number computed, and every ITR JSON built entirely in your browser. Filing itself is done manually on [incometax.gov.in](https://incometax.gov.in) (as it must be).

## What it does

- **Universal local document ingestion** — text-layer PDFs (in-browser password unlock for encrypted CAS/bank statements), scanned PDFs & phone photos via lazy-loaded Tesseract.js OCR, CSV/XLSX/JSON.
- **6 smart extractors** (deterministic regex/table parsers, no LLM arithmetic): Bank Statements, CAS (CAMS/KFintech/NSDL), Form 16, Form 26AS/AIS/TIS, 80G donations, Rent Agreements (+ HRA with 2026 metro rules).
- **All 7 ITR forms** — official CBDT schema-validated JSON export for ITR-1 through ITR-7 (ITR-7 beta: CBDT schema is draft V0.1), validated in-browser against the official AY 2026–27 schemas before download.
- **Deterministic engine** — old vs new regime comparison (with marginal relief, 87A, surcharge tiers), entity tax rates (firm 30%, company 25/30% + MAT 115JB, trust MMR), ITR 1–7 router, AIS/26AS mismatch detection, CBDT Category A/B/D checks, notice-risk score.
- **Notices & Replies** — guided response workflows and copy-ready draft replies for 143(1)(a), 139(9), 148, 131/133(6) and AIS feedback, with statutory deadline guidance and a persistent case log.
- **Planner** — advance-tax installments with 234B/234C interest, TDS tracker, HRA vs home-loan optimizer, regime what-if simulator, multi-year snapshots.

## Important honesty notes

- This is a **preparation aid, not a substitute for a Chartered Accountant**. It does not file for you, does not sign audit reports, and does not represent you before the tax department. For high-stakes or ambiguous positions, consult a CA.
- Verify every figure on incometax.gov.in before filing. Tax rules are re-verified each Budget via the update pipeline below.
- Local parsing of arbitrary bank/broker formats can miss or misread values — the evidence drawer lets you review and correct every extracted number before it is used.

## Privacy

There is no server. Documents never leave your device; state lives only in your browser's `localStorage`. You can audit the entire network activity of the page — it makes no external requests.

## Develop / build / deploy

```bash
npm install
npm test          # 70+ tests incl. live validation of all 7 official ITR schemas
npm run build     # static site in dist/ (base './' — deployable to GitHub Pages / Netlify as-is)
npm run preview   # local preview of the built site
```

## Updating tax rules after each Budget

Tax law changes once a year (Finance Act + new ITR schemas). The update pipeline is **human-reviewed by design**:

1. Download the newly published ITR JSON schemas from incometax.gov.in into a staging folder.
2. Run `npm run update:rules -- <staging-folder>`.
3. Review `gov_docs/incoming/REVIEW_CHECKLIST.md` — it diffs the new schemas against the vendored ones, lists every structural change, and flags which rules in `src/rules/registry.ts` / `src/rules/yearRules.ts` must be re-verified.
4. Only after verification, promote files into `gov_docs/schemas/` and update rule tables. `npm test` runs every registry rule's embedded test cases, so a broken update fails loudly.

## Architecture

- Vite 6 + TypeScript SPA, no framework, no backend.
- `src/engine/` — deterministic tax engine, builders, notice catalog, planner.
- `src/engine/builders/` — one CBDT-schema-validated JSON builder per ITR form + shared helpers.
- `src/rules/` — versioned rule registry (dual 1961/2025 Act refs) + per-AY rule tables.
- `gov_docs/` — official CBDT AY 2026–27 ITR schemas & validation rules (read-only).
- `src/engine/parsers/` — local-only document parsing (pdfjs, tesseract.js, xlsx).
