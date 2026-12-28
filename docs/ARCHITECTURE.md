# Architecture

```text
Browser → Node HTTP server → isolated SQLite execution ledger
                         ↘ reviewed obligation comparison → clause and evidence links
                         ↘ optional pinned Cooked runner → independent read-only SQLite observation
```

The TypeScript server uses Node's built-in SQLite API. Its loopback operator interface serves synthetic Workshop comparisons, review and saved results. `PORT` selects the listener, `DEMO_DIR` selects the SQLite workspace, and `COOKED_SOURCE_DIR` selects a separately verified external installation. The server initializes storage when the directory is empty. Retain the whole data directory when testing operator persistence across restarts.

For a restricted judge workspace, set `JUDGE_MODE=1`, an absolute writable `DEMO_DIR`, and `PORT`. The judge can use Workshop and view recorded Cooked evidence. Live external execution, imports and source analysis are operator functions. Judge sessions isolate visitors and require a fresh session after restart. `/health` is the readiness check. An eventual HTTPS deployment needs a trusted reverse proxy, a private backend listener, persistent writable storage and an exact `PUBLIC_ORIGIN` HTTPS origin. This repository supplies a local launch.
