# CoMemor v1.2.0

**Release Status:** Prepared locally (not yet tagged or published)  
**Target Tag:** `v1.2.0`  
**Schema Version:** `1` (no breaking record-schema changes)  
**Node.js Requirement:** `>= 22.5.0` (built-in `node:sqlite`)  
**MCP Baseline:** SDK `1.x` (`@modelcontextprotocol/sdk@1.32.2`, protocol `2024-11-05`)

## Summary

CoMemor `v1.2.0` consolidates recent contributor fixes and performance improvements, hardens command-policy, redaction, poisoning-detection, and dashboard-bridge boundaries, renames the default workspace storage directory from `.agent-memory/` to `.comemor/` with automatic legacy migration, and adds an official discoverable Agent Skill (`skills/comemor/`).

## Highlights

- **Default directory renamed to `.comemor/` with safe migration:** New workspaces store memory in `.comemor/`. Existing `.agent-memory/` directories are automatically renamed on server startup when `--dir` / `AGENT_MEMORY_DIR` is not explicitly set. If renaming fails (for example due to open file locks or permissions) or the legacy path is a symlink, CoMemor does **not** create an empty `.comemor/` folder — it warns on `stderr` and continues using `.agent-memory/`. If another process finishes the rename concurrently, CoMemor uses `.comemor/` cleanly instead of recreating `.agent-memory/`. If both directories exist, `.comemor/` is used and `.agent-memory/` is left untouched. The read-only dashboard bridge discovers `.comemor/` first and falls back to `.agent-memory/`.
- **Official CoMemor Agent Skill (`skills/comemor/`):** Added an [Agent Skills](https://agentskills.io) package (`SKILL.md` + `references/setup.md`, `references/tool-reference.md`, `references/workflows.md`, `references/security.md`). Once published to GitHub, install with:
  ```bash
  npx skills add CoMemor/CoMemor --skill comemor
  ```
- **Bun and Deno lockfile support (`#32`):** Environment snapshots and staleness checks now cover `bun.lock`, `bun.lockb`, and `deno.lock` (`#38`, `#39`).
- **Batched `find_fix` I/O (`#42`):** Verification-event log reads and workspace lockfile hashing are hoisted to once per `find_fix` call instead of once per candidate.
- **Dashboard provenance & retrieval hardening (`#19`, `#20`, `#23`):** Surfaced Git branch provenance and Wilson confidence context in the dashboard, handled quoted Windows package-manager paths, and hardened tie-breaking, diagnostic signals, and invalid timestamp handling.
- **Licensing, SPDX, & CLA automation:** Added Harmony Individual CLA (`CLA.md`), `CONTRIBUTORS.md`, `REUSE.toml`, SPDX header checks, and production dependency license-check workflow.
- **Landing Page v3 & Unified Navigation (`#49`):** Redesigned landing page v3, unified navbar across `web/`, and fixed scroll-sticking layout reads.

## Bug Fixes

- Fixed lockfile staleness false positives by unifying `getLockfileHashes` across `src/core/environment.ts` and `src/core/staleness.ts` (`#41`).
- Fixed concurrent JSONL creation truncation by initializing `records.jsonl` and `verification-events.jsonl` with `flag: 'a'` (`#55`), and ensured `VerificationEventStore.append()` recreates the file if deleted after construction.
- Eliminated a TOCTOU race in `record_verification_outcome` via atomic locked `appendIfNew()`.
- Fixed latest-outcome verification counts in both `MemoryService.getStats()` and `BridgeStorage.getStats()` so records whose latest outcome is `failed` are counted as failed rather than passed.
- Honored `allowApprovalQueue: false` in `MemoryService.verifyFix()` so approval-queue logging can be skipped cleanly.
- Fixed false-positive workspace-escape rejection on `go test ./...` and filenames starting with `..` (e.g. `..foo`).
- Fixed quoted Windows binary path parsing in `extractCommandFamily()`.
- Stripped `\0` bytes in `buildFts5Query()`, C1/BiDi control characters in interactive CLI output, and capped `/log` reads to the trailing 256 KB.
- Fixed `VERIFY_FIX_SCHEMA` / `LIST_MEMORY_STATS_SCHEMA` `maxLength` parity, `reportedAt` `format: 'date-time'`, `record_failure_success` tool-name typos (`OverviewScreen.tsx`, `RecordBrowserScreen.tsx`, `LiveFeedScreen.tsx`), `SAFE_WORKFLOW_TEXT` step 7 (`record_verification_outcome`), and documentation inaccuracies around `attemptId` idempotency, 128 KB payload limit, `docs/threat-model.md` facts, `docs/limitations.md`, and fingerprint computation.
- Added tie-breaking regression coverage for fresh, stale, and quarantined candidates (`#36`).

## Security Improvements

- **Command policy hardening (`#30`, `#45`/`#48`, `#46`/`#47`, audit fixes):**
  - Validated raw commands **before** redaction in `MemoryService.verifyFix()` so secrets inside quoted env assignments cannot mask shell metacharacters (`;`, `$(...)`), then redacted `proposedCommand`, `parsed.args` (in both `dry_run_allowed` and `pending_approval` responses, including de-quoted env values containing spaces or escaped quotes), `policyReason`, and queued approval entries. Also redacted `input.command` before debug logging in `MemoryService.recordFailure()`.
  - Preserved quoted paths and cross-platform containment (`#30`).
  - Blocked Windows drive-relative paths (`#45`/`#48`), including same-drive `C:secret.txt` on Windows workspaces.
  - Honored latest `approve`/`reject`/`deny` decision in `hasResolvedApproval()` (`#46`/`#47`) and treated empty `approvalId: ""` as mismatch.
  - Blocked NUL bytes (`\0`), attached inline-code flags (`python3 -cprint(1)`, `bun -e"..."`), short-option clusters (`python3 -uc`, `bun -pe`, `bun -ir`, `bun -xr`), stdin script execution (`python3 -`, `bun -`), `bun`/`node` preload flags (`-p`/`--print`/`-r`/`--preload`/`--require`/`--import`/`--loader`/`--experimental-loader`), out-of-workspace and shell-expanded binary paths (`/tmp/evil/npm`, `../bin/npm`, `\\host\share\npm.exe`, `~/bin/npm`, `$HOME/bin/npm`, `%USERPROFILE%\bin\npm.cmd`), attached short-flag paths (`tsc -p/etc/passwd`), home/shell variable expansions (`~/`, `$VAR`, `${VAR}`, `%VAR%`), `file:` workspace escapes (`file:../outside`, `file:/etc/passwd`), and VCS shorthand/SCP specs (`github:`, `git@host:org/repo`, including `--flag=value`).
  - Elevated risk ratings for `npm x`, `pnpm dlx`, `yarn dlx`, `bun x`, `cargo install`, and `go test -exec` (`high`), and `npm pkg set`, `npm exec`, `pnpm exec`, `yarn exec`, `bun exec`, attached `python -m<mod>`, non-blocked `--node-options`, and npm-family `--script-shell` (`medium`), skipping Cargo `+toolchain` selectors and leading value-taking flags (including `--yes`, `--dir`, `--cwd`, `--prefix`, `-C`, `--package`, `--store-dir`, `--logs-dir`, `--env-file`, `--script-shell`, `--node-options` and npm prefix abbreviations `--node-o`..`--node-option`) when locating subcommands. Blocked preload, eval, config, inspect, report, test-reporter, network-imports, policy, security-revert, localstorage-file, prof, nested `--node-options`, remote URL, and `file:`/`path`-escaping flags inside `--node-options` (and its npm prefix abbreviations).
- **Secret redaction hardening:** Added `github_pat_`, `Authorization: Basic`/`Digest`/`Token`/`ApiKey`, `Proxy-Authorization`, `X-Api-Key`, JSON credential fields (with escaped quotes and `db_password`, `authorization`, `x-api-key`, `secretKey`, `sessionToken`, `bearerToken`, `aws_secret_access_key`), escaped quotes inside quoted env secret assignments, suffixed env keys (`*_SECRET_KEY`, `*_TOKEN_VALUE`, `AWS_SECRET_ACCESS_KEY`), truncated PEM private keys, unbounded Tier 2 entropy matching (`{20,}`), non-greedy `Basic` matching inside JSON strings, `@`-in-URI-password handling without false-positiving URL paths like `http://localhost:3000/foo@bar`, and ordered `ANTHROPIC_KEY_REGEX` ahead of `OPENAI_KEY_REGEX`. Redacted `evidenceRef` in `record_verification_outcome`.
- **Poisoning homoglyph & BiDi coverage:** Added uppercase Cyrillic and Greek confusables, mapped Cyrillic palochka (`\u04CF`), and flagged BiDi isolate characters (`\u2066-\u2069`) while keeping pure non-Latin text unflagged.
- **Dashboard bridge hardening:** Rejected missing/empty and non-loopback `Host` headers (DNS rebinding mitigation), aligned IPv6 `[::1]` CORS origin handling (emitting SSE `Access-Control-Allow-Origin` only for valid loopback origins), kept explicit nonexistent `explicitDir`, `AGENT_MEMORY_DIR`, `--dir <path>`, and `--dir=<path>` paths instead of falling back to another workspace, clamped `GET /api/records` `limit`/`offset`, rejected unknown approval IDs (`404`) and non-string `operatorNotes` (`400`, capped at 2000 chars, pattern-only best-effort redaction) on `POST /api/approvals/:id/decision`, guarded SSE writes against closed-socket errors, and closed `LogTailer` handles on shutdown.
- **Production dependency updates:** Updated transitive `hono` (`4.13.17` → `4.13.28`, `GHSA-fchq-xxfc-3c5m`) and `dashboard/bridge` `semver` (`7.8.5` → `7.8.6`, `GHSA-rfgr-cjwv-66j6`), resulting in **0 production vulnerabilities** (`npm audit --omit=dev`) across root, `dashboard/bridge`, and `dashboard/frontend`.

## Contributors

Thanks to everyone whose work since `v1.1.5` is included in this release:
- `@Aditya8369` (Aditya Mahajan) — `#19`, `#23`, `#24`, `#30`
- `@Sketchh111` (khushal khairnar) — `#20`
- `@monica-a-git` (Monica A) — `#29`
- `@AzoicEmbassy` — `#32`, `#36`, `#38`/`#39`
- `@Sreevalli20` (Sreevalli20) — `#41`, `#42`
- `@SJ2006-stack` (Shriansh Jaiswal) — `#47` (`#46`), `#48` (`#45`)
- `@RavaniRoshan` (RavaniRoshan) — `#55`
- `@PrasannaSaiS` (Prasanna Sai S) — `#49`, SPDX/REUSE/license/CLA automation, audit & release prep

*(All GitHub `@handles` were verified from `CONTRIBUTORS.md`, GitHub noreply commit emails in `git log v1.1.5..origin/main`, or CLA signature commit `a022d5b`.)*

## Installation & Upgrade

```bash
npx comemor@1.2.0
# or headless MCP-only mode
npx comemor@1.2.0 --no-dashboard
```

Existing `.agent-memory/` directories are renamed to `.comemor/` automatically on first startup when no explicit `--dir` or `AGENT_MEMORY_DIR` is set. See [`docs/operations/migration-guide.md`](../../docs/operations/migration-guide.md) for manual steps and `.gitignore` updates.

## Known Limitations

- Redaction is best-effort (whitespace-split, URL query parameters and percent-encoded tokens, short keys, and unlabeled hex-only secrets may bypass detection; dashboard `operatorNotes` use pattern-only best-effort redaction).
- Poisoning detection is heuristic, not a complete prompt-injection defense.
- `verify_fix` performs static policy assessment only; CoMemor never executes commands and is not an OS sandbox.
- `approvals-resolved.jsonl` is a local workspace audit record, not cryptographic human authorization.
- Root dev-only advisories remain in `vitest@3.2.7` / `tinypool` (not shipped in the published npm package; tracked for a separate `vitest@5.x` upgrade PR). Production `npm audit --omit=dev` reports **0 vulnerabilities** across all three packages.
