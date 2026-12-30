# Build 39 — result-first product experience

Source baseline: `d56a3462f5cf34005ee7318d14b948016a5907a6` (product/next).
This is a local candidate, not a public deployment. The existing dark identity,
orbital scene, evidence sections and all underlying verdicts are retained.
No change to evaluator semantics or production authentication.

## Implementation

- The hero primary CTA reveals the workbench immediately; fresh verified
  outcomes are focused and scrolled only after React commits the result.
  Reduced-motion preference remains respected.
- Narrow anonymous and authenticated headers retain navigation and sign-in;
  at 320px the proof strip stacks, and the reviewed scope uses its full row.
- Finding summary now precedes detailed evidence, with the actual reviewed
  user-facing promise, delivery uncertainty, and untested scope. The
  QA/release, developer and support lenses show different interpretations
  of the same result, not different authorities or verdicts.
- Replay now exposes selectable actual paired trace events and their first
  reported sequence difference. Each node shows reported component,
  operation, source references and available record links; missing events
  remain missing and no inferred source is promoted to observed evidence.
- Both JSON and plain Markdown downloads are gated by current validated
  response; changing controls also disables stale record-inspection buttons.
- Workspace mappings require explicit confirmation/rejection; selecting an
  interaction drafts but does not approve it. Project and source changes
  clear stale details and disable approvals against other revisions.
- Six-step onboarding connects existing source, mapping and obligation review
  actions to an exact-revision execution binding. The form requires an actual
  SHA-256, explicit argv, relative disposable SQLite path, table, ID and
  correlation columns, optional fixed scope, authorized endpoints and a bounded
  runtime. It submits the versioned collector object and requires review plus
  separate explicit consent; editing the reviewed configuration invalidates
  authorization. A binding approval is not execution or durable evidence.
  Advanced optional HTTP observation is restricted to an explicit local 127.0.0.1 test port and an authorized POST endpoint. It records response IDs rather than proving persistence and remains distinct from SQLite readback.
  The legacy full workspace and runner remain available; this does not add
  hosted OAuth, a general collector wizard or automatic source inference.

## Verification

Build the frontend, then run from the repository root:

```bash
npm run build:judge
npm run typecheck
ATC_CHROMIUM_PATH=/path/to/chromium node judge-web/build39-ux-check.mjs
ATC_CHROMIUM_PATH=/path/to/chromium node scripts/verify-judge-preview.mjs
ATC_CHROMIUM_PATH=/path/to/chromium node scripts/verify-landing-polish.mjs
```

The new browser test uses real loopback HTTP and the local-only test identity
provider at port 4174 (the preview's declared local auth origin), never hosted
accounts. It tests 320, 390, 768, 1440 and 1920px, keyboard entry,
reduced-motion and normal-motion focus, result graph, evidence dialog,
downloaded report, stale disablement, withheld-evidence abstention, explicit
mapping review, project changes and collector authorization. Use the actual
fixture content hash, not a manufactured hash. Verify the merged collector
execution separately; this UI test does not claim to run new experiments.

Baseline local source archive reproduced: at 1440×900, default completed CTA
left `scrollY=0` and the result at Y=2455.2; at widths 320/390, the
header/menu right edge was 442.3px. After implementation the corresponding
result top is approximately 20px with focus on `comparison-result`; header
right edges fit all target widths. No public alias was changed.
