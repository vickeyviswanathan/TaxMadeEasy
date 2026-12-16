# Schema Update Review Checklist (generated 2026-12-16T10:28:29.078Z)

Source staging dir: C:\Users\Vivek\AppData\Local\Temp\cbdt-test\changed

**Structural changes detected.** For each delta below:
1. Re-verify any `TAX_RULES_REGISTRY` rule (`rule_id` in src/rules/registry.ts) touching the affected ITR forms/schedules.
2. Re-verify the affected slabs/caps/rates in `src/rules/yearRules.ts` (src/rules/yearRules.ts) against the new CBDT Validation Rules PDF.
3. Update affected builders under `src/engine/builders/` and their schema-validation tests.
4. Only then promote files from `gov_docs/incoming/` into `gov_docs/schemas/`.

## ITR-1_2026_Main_V1.1.json
**Structural deltas: 1 added, 0 removed, 0 type-changed**

Added:
- `newFieldTest` 

Removed:
- (none)

Type-changed:
- (none)

