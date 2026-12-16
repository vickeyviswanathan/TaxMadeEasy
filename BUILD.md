# BUILD.md — v2 No-Compromise Local Document Ingestion + OCR + ITR-1 & ITR-2 Export

## Goal
Upgrade the **100% browser-local India CA Tax Intelligence Workbench** so you can drop **every real-world tax document** locally (zero uploads, zero accounts, manual filing on `incometax.gov.in`):
1. **Universal Local Document Engine (`pdfjs-dist` + `tesseract.js` OCR + `xlsx`):**
   - Native text-layer **PDFs** with **in-browser password unlock modal** (for encrypted CAS, Bank Statements, Form 16, Form 26AS/AIS).
   - **Scanned PDFs & Phone Photos (`.png`, `.jpg`, `.jpeg`, `.webp`)** via browser-local **Tesseract.js OCR** (lazy-loaded on demand so initial page load stays fast).
   - **Spreadsheets & Structured Data** (`.csv`, `.xlsx`, `.xls`, `.json`, `.txt`).
2. **All 6 Smart Document Classifiers & Extractors (Deterministic Regex + Table Parsers):**
   - **Bank Statements** (`.pdf`/`.csv`/`.xlsx`): Auto-sum Savings Interest, FD Interest, Dividends, Salary credits, Rent outflows, and flag SFT high-value deposits (`> ₹10L`).
   - **CAS (CAMS / KFintech / NSDL)** (`.pdf` + password): Extract MF STCG/LTCG redemptions, Dividends, and ELSS (`80C/123`).
   - **Form 16 (Part A & B)** (`.pdf`/`.txt`/photo): Extract PAN/TAN, Gross Salary, HRA `10(13A)`, Standard Deduction, `80C`/`80D`/`80CCD`, and TDS u/s `192`.
   - **Form 26AS / AIS / TIS / Form 16A** (`.pdf`/`.json`): Extract total TDS/TCS (`192`/`194A`/`194J`/`194S`) and auto-populate AIS reconciliation fields to catch `143(1)(a)` mismatches.
   - **80G Donation Receipts** (`.pdf`/`.txt`/photo): Extract Donee PAN, 80G URN/Reg No., Amount, and 50% vs. 100% eligibility cap.
   - **Rent Agreements & Rent Receipts** (`.pdf`/`.txt`/photo): Extract Monthly/Annual Rent, City (Metro 50% incl. 2026 rules for Bengaluru/Hyderabad/Pune/Ahmedabad vs. Non-Metro 40%), Landlord PAN (flags mandatory PAN if annual rent `> ₹1,00,000` for **Form 124 / 12BB**), and auto-compute HRA exemption.
3. **Per-File Review & Evidence Drawer (Zero Silent Guessing):**
   - Every uploaded document shows its detected type, extracted values, confidence/warnings, and lets you toggle/edit/remove that file's contribution before recalculating.
4. **Official CBDT-Schema-Validated ITR-2 JSON Export (Alongside ITR-1):**
   - Add `buildITR2JsonDraft()` validated via `ajv-draft-04` against `gov_docs/schemas/ITR-2_2026_Main_V1.2.json` (covering Salary, Capital Gains `Schedule112A` / `ScheduleCGFor23`, Crypto `ScheduleVDA`, and Foreign Assets `ScheduleFA`).

## 4-Line Brief
```text
OWNS:       package.json, src/engine/parsers/*, src/engine/caAdvisor.ts, src/engine/itr2Builder.ts,
            src/rules/types.ts, index.html, src/styles.css, src/main.ts, tests/*, HANDOFF.md
NEVER:      gov_docs/* (read-only official schemas & PDFs), cloud uploads, auth/login screens,
            LLM tax arithmetic, ERI auto-submission
DONE WHEN:  (1) npm test passes 100% covering all 6 document extractors (Bank, CAS, Form 16,
                26AS/TDS, 80G, Rent Agreement + HRA metro rules) AND real ajv-draft-04 schema
                validation of BOTH ITR-1_2026_Main_V1.1.json and ITR-2_2026_Main_V1.2.json
            (2) npm run build passes with 0 TypeScript/Vite errors (OCR lazy-loaded)
            (3) Live browser QA on desktop (1280x800) & mobile (390x844) passes with 0 console errors
            (4) Read-only skeptic subagent returns VERDICT: APPROVED
REPORT:     file:line citations + real npm test / npm run build / browser QA output
```
