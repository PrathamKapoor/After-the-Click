# Build 34 — independent scoped SQLite readback

An application process may produce any stdout it wishes. The runner now records only a digest of stdout as telemetry. It never converts child-reported rows or attempts to independent primary evidence.

For an approved local experiment, set the binding's collectorConfig to an explicit JSON object, not merely a list of collector names:

```json
{"version":1,"scriptSha256":"<SHA-256 of exact approved local argv[1] script>","sqlite":{"file":"probe.db","table":"bookings","idColumn":"id","correlationColumn":"correlation_key","fresh":true}}
```

The runner checks the absolute driver script hash before and after execution; creates a disposable directory; performs separate read-only SQLite reads before and after the app; uses parameterized generated correlation and validated identifiers; and returns only stable row IDs. Relative paths cannot escape the work directory or refer through symlinks. An explicitly approved absolute path is usable for an isolated external application. A zero pre-run record count and at least one independently read post-run record are required; otherwise the collector abstains because trigger execution is not independently established. Set optional `fixedScope:{"column":"customer","value":"test-owner"}` to constrain a second identity dimension.

For the Cooked driver passing the generated UUID as `--correlation-key`, the planned integration config is an explicit absolute isolated SQLite path and:
```json
{"table":"state","idColumn":"id","correlationColumn":"owner","jsonState":{"key":"pickup:v1","keyColumn":"key","payloadColumn":"payload","array":"orders","hashedCorrelation":true}}
```
The runner hashes the generated UUID and independently filters JSON state by owner. No live Cooked integration or production claims are made by this document; the actual target must be running in disposable isolated storage and the operator must approve exact driver and endpoints.

Limits: local script SHA verifies that exact script, not the complete target application, dependencies or remote revision. The workspace snapshot digest is a declared binding identity. The approved process still runs under local OS rights; sandboxing/container enforcement is not supplied here. Application stdout cannot establish actual response equivalence; until an independently observed HTTP attempt pair is available, idempotency response-dependent claims must abstain. The runner does not yet independently prove that both requests occurred; record-count verdicts apply only to the scoped durable records actually observed. Do not market this as arbitrary code or full application attestation. Legacy bindings such as ["sqlite","http"] run but cannot provide primary evidence. Existing managed and recorded synthetic workflows are not removed.

## Direct HTTP repetition mode
For an already-running disposable loopback target, add to the approved collector config
`"http":{"baseUrl":"http://127.0.0.1:34974","endpoint":"/checkout","correlationField":"request_id","outcomeIdField":"id","body":{"customer":"test-owner","item":"notebook","qty":2},"timeoutMs":5000}`
and list `POST /checkout` among approved endpoints. The runner directly performs the reviewed HTTP attempts and does **not** execute the startup argv in this mode: the target is already running. The registered script digest remains a reviewed binding identifier, not evidence of execution. This is a bounded loopback-only repetition mode; it is not generic fault injection or a hosted request facility. Missing or invalid HTTP approval abstains. A failed/incomplete HTTP pair does not establish trigger/equivalence; two independently observed distinct rows may still refute the duplicate constraint. Legacy child-driver mode continues to expose only scoped durable evidence and unverified telemetry.
