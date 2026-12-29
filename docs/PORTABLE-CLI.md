# Local comparison CLI and receipt v1

The Node 24 CLI consumes the existing evaluator v2 JSON transport. Run it from a checkout with the declared dependencies installed. It executes no user commands and performs no network calls. The frozen evaluator entry point is unchanged.

```sh
node scripts/atc-cli.ts validate schemas/evaluator-v2/examples/reviewed-comparison.json
node scripts/atc-cli.ts compare schemas/evaluator-v2/examples/reviewed-comparison.json --trusted-readback --output receipt.json
node scripts/atc-cli.ts verify schemas/evaluator-v2/examples/receipt-v1.json --expected-sha256 cc2f8682808adb98a83ef31313e899d59b3b885038776f1af1f6d6b205321676
node --test test/portable-cli.test.ts
```

`validate` checks the envelope and comparison semantics without claiming evidence is authentic. `compare` produces one JSON receipt on stdout. Reviewed comparisons require the explicit `--trusted-readback` flag: the operator must independently authenticate and authorize the supplied readbacks. Imported comparisons are unverified and cannot acquire authority through this flag. The input is a bounded JSON file, not an executable collector, manifest of arbitrary commands, or live connection. Consult [the evaluator v2 contract](../schemas/evaluator-v2/README.md) for bindings, schemas and examples.

A receipt includes the input and evaluation; protect it as potentially sensitive. Its SHA-256 digest covers `payload`, canonicalized as UTF-8 JSON with object keys recursively sorted and array order preserved. Digest verification requires an expected 64-character lowercase digest supplied through an independent trusted channel; detached signature verification is also available as described below. A digest stored beside the same receipt is only an illustrative fixture, not an independent trust anchor. After checking the anchor, verification recomputes the evaluation from the snapshot input and checks that it agrees with the recorded evaluation. Evidence authenticity, source freshness and any retained raw records require independent checks. Digest verification supplies no signature, timestamp, or live evidence recheck. Do not use it as a substitute for an authenticated ledger or approval.

Successful validation and verification exit 0. Comparison exits 0 when the candidate is supported, 10 when its reviewed evidence is refuted, and 11 when unresolved or incomparable. A structured JSON error on stderr exits 2 for input or usage errors, 3 for receipt or recomputation mismatches and 4 for infrastructure errors such as permission or disk failures. Existing refuted clauses fail the release gate with exit 10; a possible fix exits 0 only when the candidate is supported for the evaluated scope. A completed comparison always writes its receipt to stdout, including exits 10 and 11; CI should retain it before failing the job. The local Node test above is the deterministic CI fixture; it checks each exit category, tampering, absent trust anchor, and the checked-in receipt against a pinned digest. It makes no deployment or remote-service assertion.

## Detached signature verification

Alternatively, verify with an independently trusted Ed25519 public key (SPKI PEM) and a detached, standard base64 signature file:

```sh
node scripts/atc-cli.ts verify receipt.json --public-key trusted-public.pem --signature receipt.sig.b64
```

The signer signs the UTF-8 bytes of the canonical `payload` JSON (the same bytes hashed for the receipt digest), using Ed25519's standard signing operation. The signature is external to the receipt. Obtain the public key through a trusted independent channel; the CLI does not fetch, generate or trust a key from the receipt. This confirms that the matching key signed those bytes; it does not establish the signer's authorization, evidence truth, completeness, or continued availability. Key management, revocation and timestamping are outside this CLI. Invalid signatures or changed signed payloads exit 3; malformed keys or encodings exit 2.

## Local package and CI

The checkout entry point is TypeScript. Node does not strip TypeScript under `node_modules`, so do not install the root source tarball and invoke its `.ts` file. Stage a compiled, self-contained local package instead (TypeScript 5.9 from the checkout is required). On PowerShell:

```powershell
$stage = node scripts/pack-portable.mjs
Push-Location $stage
npm pack --ignore-scripts
Pop-Location
# In a separate initialized consumer directory, install the produced .tgz:
npm install --offline --ignore-scripts --omit=dev --no-audit --no-fund <path-to-tgz>
# Use the installed atc binary, or node node_modules/after-the-click-cli-local/scripts/atc-cli.js
```

The staging tool creates a temporary directory and does not publish. The package has no runtime npm dependencies. Node 24 remains required. Clean up the staging and consumer directories according to your environment's policy. No package has been published by these instructions.

[GitHub Actions example](../examples/ci/github-actions-gate.yml) uses read-only repository permission and disables persisted checkout credentials. Its final gate intentionally fails with exit 10 for `regression.json`; remove the example or replace it with independently collected authorized evidence for an actual deployment. The fixture test asserts: HTTP-only and withheld evidence exit 11, duplicate candidate effects exit 10, and corrected effects exit 0. These are synthetic readback cases: an HTTP 504 followed by 200 is a possible surrounding scenario, but the JSON does not capture or independently verify HTTP responses. The candidate comparison is driven by scoped readback records, not response status. `--trusted-readback` is an operator assertion, not authentication of a CI fixture.
