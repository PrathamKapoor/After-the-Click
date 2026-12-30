# Developer value: what survived comparison?

**A well-written Playwright request test plus scoped SQL is an effective baseline.** For the document job test it detected the same seeded duplicate as the reviewed platform and verified the same repair. The portable advantage tested here is keeping the reviewed rule, revision, scope, receipts and abstentions together and re-running them. That does not make the small baseline faster to replace or prove that a developer saves time.

## Paired developer benchmark

Run the three arms against equal immutable revisions of the synthetic Express document API plus its **separate processing worker**, not on three different demo examples. The conventional arm uses actual Playwright `APIRequestContext` (not a rendered browser), two POSTs, independent scoped SQL and independent worker-completion polling. The reviewed and assisted arms use actual workspace auth, review/consent, the local execution runner, HTTP stimulus, scoped SQL readback, report and separate verification of the physical queues. The assisted arm can accept verified proposals but cannot choose a mapping that does not agree with the reviewed one. Generated config-edit counts are machine proxies, not developer effort.

Six tasks: initial setup; rename the queue table; move the API route; change user-facing wording; change a shared scheduling dependency to enqueue duplicates; repair the original helper with unrelated controls retained. Every candidate runs on three separate disposable instances per arm. Rotate order by task and repetition; run each complete task/arm alone, though the shared machine can have other work. Across 54 executions, **18 per arm**, all returned their expected verdict in the first full run. Wall time includes local setup and teardown; active operation time excludes some setup. The two windows answer different questions. The parent CPU counter excludes child processes, so **no total compute-cost claim** follows. No human productivity study was performed.

First development-run medians (not final freeze): conventional **227.73 ms** wall / 77.20 ms interaction; reviewed **573.26 ms** wall / 223.36 ms interaction; assisted **576.50 ms** wall / 219.98 ms interaction. The platform arms in this initial run still paid for creating an unused baseline request context. This was removed; the handoff evidence's final measured distribution is authoritative for the frozen code and includes sample sizes, extrema, medians, paired wall differences, p90 nearest-rank, each task's changed source files, approvals and mapping counts. Compare within each task; these measurements do not establish that any arm wins generally.

## Conservative execution selection

Nine new immutable change pairs include direct import, rename and rewiring, deleted route, JSON runtime configuration, SQL migration, worker startup behavior, shared helper, unsupported runtime file and documentation. A synthetic fixture exposes two actions; both are executed on every baseline and candidate before assessing what the recommendation would omit. A deleted route reports **unavailable**, not a pass. The scorer compares physically observed counts/route availability as well as preregistered relevant actions. Early replay selected **18 of 18**, omitted **zero relevant actions** and saved **zero executions**. Runtime uncertainty can legitimately cause full fallback, even for a documentation-only candidate. This is not a general claim of either selection safety or cost savings. Separate narrow Build 54 fixtures show selective execution may be possible. Full remains the default.

## Reproduce

From the repository root with Node 24, Git and locked dependencies:

~~~sh
npm ci --ignore-scripts --no-audit --no-fund
npm --prefix fixtures/independent-async-documents ci --ignore-scripts --no-audit --no-fund
mkdir e61
node scripts/paired-maintenance61.mjs e61/paired
python3 scripts/summarize-maintenance61.py e61/paired/paired.json e61/distributions.json
node scripts/selection-oracle61.mjs e61/selection
~~~

Both commands require new output directories. Each produces its actual immutable synthetic repository bundle; none pushes a ref. An assisted proposal is never an approval. The setup path is exercised locally only. For the **separate 22-case legacy comparison** install `fixtures/independent-reservation-express` with the same locked `npm ci` flags. Run `node scripts/qualify-portfolio64.mjs e61/portfolio /path/to/StudyPilot` with the pinned public StudyPilot source that you are authorized to read. Without the checkout its six cases are explicitly blocked and the other 16 still run. See the qualification reports for actual results; do not add those cases to the 100-case constructed sample. Cooked has a separate pinned source and harness.
