# Decisions
- Preserve the verified Build48 history and existing publication/stable demos. New commits are owner-authorized local engineering, not evidence of human-only authorship or hosted attribution.
- Receipt integrity: historical verdicts are immutable. Missing/changed/withdrawn/out-of-scope receipts or changed manifest invalidate current verdict; legacy positive labels without anchors cannot be promoted. Independent tamper and positive restoration controls verify the new semantics.
- Impact: static analysis identifies hypotheses. Optional resource and package-alias uncertainty and Git executable-mode changes require full fallback. No omission earns a verdict.
- Execution: trusted local is not hostile isolation; required container isolation fails closed. Postgres disposable native result is not Neon certification. Cancellation never promises rollback.
- Developer config: explicit trusted policy and collector digests and physical budgets must agree; no unsupported endpoint allowlist is silently ignored. Full CI gate remains conservative.
- Auth: local operator-specific impact analysis is unavailable in hosted environments. Production credentials and explicit secure callback origin must be supplied separately.
- Prior attempts and independent discoveries are preserved as historical evidence; later reruns identify scope and correction without silently overwriting results.
