# Build 47 — Product experience

Baseline: consolidated Build 34–40 tree at 673c7bba9aebb5719c12be27aace9979ea9d38d0. Preserve public demos, jade/graphite colors, existing artwork, typography and responsive motion.

## Product changes
- The primary result now shows exact affected clause and side-by-side numerical counts by the first viewport, then expands into the full reviewed promise, evidence, report and technical timeline. First repetition counts are identified when repeated; withheld readback remains Unknown.
- Paired trace graph filters sequence differences, durable-record availability, source locations, unknown counterparts and retry attempts. Sequence alignment is derived, not proof of causality. Source links bind to deployment Git revision when available; local/unpublished locations remain copyable rather than claiming an external GitHub link exists.
- Supports QA, developer and support perspectives without changing evaluator authority. A user can stop waiting for a public comparison, with explicit acknowledgement that the disposable server run may still finish. Workspace cancellation is separately routed to server-side cancellation.
- Automatic onboarding proposal uses the latest server source proposal only when revision matches; all fields are static/inferred/unknown, no automatic approval or execution. Prior reviewed mapping, obligation, binding and run progress comes from the server; the selected authorized project ID persists only in session storage and is checked against the authenticated project list. Form state never stores secrets or consent in browser storage.
- Advanced reviewed collector form accepts legacy SQLite, bounded explicit readbacks (unique IDs; SQLite and operator-whitelisted loopback PostgreSQL declarations), and optional direct loopback HTTP observation with typed normal/retry/overlap/fault scenarios. Adapter fault injection is explicit and never labeled as a native failure. Server and runner own authorization, capability, execution and verdicts.
- Workspace role controls prevent misleading approval UI; source changes and project changes invalidate old local controls. Runner registrations report last observed poll and capability, not online availability. Current verdict and historical recorded verdict are distinguished; receipt metadata and explicit reasoned withdrawal use actual API state. Withdrawn/superseded evidence never becomes a current positive verdict.
- Remediation local JSON viewer renders original affected promise and witnesses, source locations, cause hypothesis, review patch digest and correction/control receipts, clearly marked imported not a fresh authenticated result. No automatic source modification or network upload.

## Acceptance
Run from repository root after `npm run build:judge`:
```sh
ATC_CHROMIUM_PATH=/path/to/chromium ATC_REQUIRE_PROPOSAL=1 ATC_REMEDIATION_REPORT=/path/to/actual/remediation.json ATC_RECORD_VIDEO=1 node judge-web/build47-ux-check.mjs
```
The script uses the exact loopback development origin 4174, disposable local auth, real comparison HTTP and API responses, viewport screenshots, keyboard, graph filters, stale and unresolved states, 2× visual viewport and equivalent 720px layout check. Controlled network failures use route aborts explicitly, not fabricated responses. Optional report must be actual Build 46 output. Browser recording requires Playwright FFmpeg. No hosted authentication or production deployment is exercised.

Before: numerical confirmation-job row bottom was 1137px at 320×568, 1093px at 390×844, and 801px at 1366×768; outside the initial viewport. After: primary actual numerical counts are visible with bottom near 313px, 318px and 334px respectively. This is viewport evidence, not a usability study or full WCAG certification.
