# Changelog

All notable changes to `CoMemor` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.2.0] - 2026-12-24

### Added
- **Default Storage Directory Renamed to `.comemor/` with Automatic Migration (`src/core/memoryDir.ts`):** New installations store memory in `.comemor/` instead of `.agent-memory/`. On startup (when `--dir` / `AGENT_MEMORY_DIR` is not explicitly set), existing legacy `.agent-memory/` directories are automatically renamed to `.comemor/`. If renaming fails (for example due to open file locks or permissions), or if the legacy path is a symlink/non-directory, CoMemor does not create an empty `.comemor/` folder — it warns on `stderr` and continues using `.agent-memory/`. If another process completes the rename concurrently, CoMemor detects `.comemor/` and avoids recreating `.agent-memory/`. If both directories already exist, CoMemor uses `.comemor/` and leaves `.agent-memory/` untouched. The read-only dashboard bridge discovers `.comemor/` first and falls back to `.agent-memory/` without mutating disk.
- **Official CoMemor Agent Skill (`skills/comemor/`):** Added an Agent Skills (`agentskills.io`) compliant skill (`SKILL.md` + `references/setup.md`, `references/tool-reference.md`, `references/workflows.md`, `references/security.md`) covering setup, exact MCP tool schemas, safe debugging workflows, and mandatory security boundaries.
- **Bun and Deno Lockfile Support (`#32`):** Added `bun.lock`, `bun.lockb`, and `deno.lock` support in `src/core/environment.ts` and staleness drift tests (`#38` / `#39`).
- **Landing Page v3 & Unified Navbar (`#49`):** Redesigned landing page v3, unified navigation, and eliminated scroll-sticking layout thrash (`web/`).

### Changed & Performance
- **`find_fix` per-candidate I/O amplification (`#42`, `src/core/memoryService.ts`, `src/core/staleness.ts`):** Hoisted verification-event log reads and workspace lockfile hashing to once per `find_fix` call instead of once per candidate.
- **Tie-Breaking Regression Coverage (`#36`):** Added tie-breaking tests for fresh, stale, and quarantined candidates.

### Fixed
- **JSONL append data loss during file creation (`#55`, `src/storage/jsonl.ts`, `src/storage/verificationEvents.ts`):** Switched JSONL file initialization to append mode (`flag: 'a'`) so concurrent writers cannot truncate records written by another process. Also ensured `VerificationEventStore.append()` recreates the file if deleted after construction.
- **Lockfile staleness false positives (`#41`, `src/core/staleness.ts`):** Unified `getLockfileHashes` across `src/core/environment.ts` and `src/core/staleness.ts` (raw SHA-256 hex across all supported lockfiles, with tolerant comparison for legacy `sha256:`-prefixed digests).
- **Atomic Verification Event Idempotency & `evidenceRef` Redaction:** Added `VerificationEventStore.appendIfNew()` to run idempotency/conflict checks (including `repositoryId`) and appends inside a single cross-process lock (fixing a TOCTOU race), and applied `redactSensitiveData()` to `evidenceRef`.
- **Latest-Outcome Verification Counting:** Fixed `MemoryService.getStats()` and `BridgeStorage.getStats()` so records whose latest outcome is `failed` are counted as failed rather than passed.
- **`verify_fix` `allowApprovalQueue: false` Honored:** Skipping approval queue logging now properly prevents writes to `approvals-pending.jsonl`.
- **Quoted Windows Binary Paths in `extractCommandFamily` (`src/core/match.ts`):** Parsed quoted executable paths containing spaces consistently with `environment.ts`.
- **Go Pattern False Positive (`go test ./...`) & `..foo`:** Tightened `isOutsideWorkspace` relative escape checks from `startsWith('..')` to exact `'..'` or `'../'` / `'..\\'`.
- **FTS5 NUL Stripping, CLI Control-Char Hardening & Tail Log Reading:** Stripped `\0` in `buildFts5Query`, stripped C1 and BiDi override characters in interactive CLI formatting, and bounded `/log` file reads to the trailing 256 KB.
- **Tool Schema & Documentation Alignment:** Added `maxLength` bounds to `VERIFY_FIX_SCHEMA` / `LIST_MEMORY_STATS_SCHEMA`, `format: 'date-time'` to `reportedAt`, fixed `record_failure_success` tool-name typos in `OverviewScreen.tsx`, `RecordBrowserScreen.tsx`, and `LiveFeedScreen.tsx`, corrected `SAFE_WORKFLOW_TEXT` step 7 (`record_verification_outcome`), and corrected `README.md` (`attemptId` idempotency instead of a 5-minute window), `docs/threat-model.md` (128 KB cap, provenance/validation/query-limit/trust-decay accuracy), `docs/limitations.md`, and `docs/operations/migration-guide.md` (fingerprint formula).

### Security
- **Command Policy Hardening (`#30`, `#45` / `#48`, `#46` / `#47`, plus audit fixes):**
  - Validated the **raw** command before redaction in `MemoryService.verifyFix()` (preventing secrets inside quoted env assignments from masking shell metacharacters like `;` or `$(...)`), then redacted `proposedCommand`, `parsed.args` (in both `dry_run_allowed` and `pending_approval` responses via `redactCommandArg()`, handling de-quoted env values with spaces or escaped quotes), `policyReason`, and queued approval records. Also redacted `input.command` before `record_failure_start` debug logging in `MemoryService.recordFailure()`.
  - Preserved quoted paths and cross-platform containment (`#30`), rejected Windows drive-relative paths (`#45` / `#48`) including same-drive `C:secret.txt`, and honored latest approve/reject/deny decision in `hasResolvedApproval` (`#46` / `#47`) while treating empty `approvalId: ""` as mismatch.
  - Blocked NUL bytes (`\0`), attached inline-code flags (`python3 -cprint(1)`, `bun -e"..."`), short-option clusters (`python3 -uc`, `bun -pe`, `bun -ir`, `bun -xr`), stdin execution (`python3 -`, `bun -`), `bun`/`node` preload flags (`-p`/`--print`/`-r`/`--preload`/`--require`/`--import`/`--loader`/`--experimental-loader`), out-of-workspace and shell-expanded binary paths (`/tmp/evil/npm`, `../bin/npm`, `\\host\share\npm.exe`, `~/bin/npm`, `$HOME/bin/npm`, `%USERPROFILE%\bin\npm.cmd`), attached short-flag paths (`tsc -p/etc/passwd`), home/shell variable expansions (`~/`, `$VAR`, `${VAR}`, `%VAR%`), `file:` workspace escapes (`file:../outside`, `file:/etc/passwd`), and VCS shorthand/SCP specs (`github:`, `git@host:org/repo`, including `--flag=value` forms).
  - Elevated risk ratings for `npm x`, `pnpm dlx`, `yarn dlx`, `bun x`, `cargo install`, and `go test -exec` (`high`), plus `npm pkg set`, `npm exec`, `pnpm exec`, `yarn exec`, `bun exec`, attached `python -m<mod>`, non-blocked `--node-options`, and npm-family `--script-shell` (`medium`), skipping Cargo `+toolchain` selectors and leading value-taking flags (e.g. `--yes`, `--dir`, `--cwd`, `--prefix`, `-C`, `--package`, `--store-dir`, `--logs-dir`, `--env-file`, `--script-shell`, `--node-options` and npm prefix abbreviations `--node-o`..`--node-option`) when identifying subcommands; blocked dangerous flags, nested `--node-options`, remote URLs, and `file:`/path escapes inside `--node-options`.
- **Secret Redaction Hardening (`src/core/redact.ts`):** Added `github_pat_` fine-grained tokens, `Authorization: Basic`/`Digest`/`Token`/`ApiKey`, `Proxy-Authorization`, `X-Api-Key`, JSON credential fields (including escaped quotes and `db_password`, `authorization`, `x-api-key`, `secretKey`, `sessionToken`, `bearerToken`, `aws_secret_access_key`), escaped quotes inside quoted env secret assignments, `redactCommandArg()` for post-tokenization env-secret arguments, suffixed env secret keys (`*_SECRET_KEY`, `*_TOKEN_VALUE`, `AWS_SECRET_ACCESS_KEY`), truncated PEM private keys without END footer, safer `@`-in-password URI handling (without false-positiving URL paths like `http://localhost:3000/foo@bar`), unbounded Tier 2 entropy matching (`{20,}` so >128-char tokens do not leak tails), non-greedy `Basic` matching inside JSON strings, and ran `ANTHROPIC_KEY_REGEX` ahead of `OPENAI_KEY_REGEX`.
- **Poisoning Homoglyph & BiDi Coverage (`src/core/poisonDetector.ts`):** Added uppercase Cyrillic and Greek confusables, mapped Cyrillic palochka (`\u04CF`), and flagged BiDi isolate characters (`\u2066-\u2069`) while preserving pure non-Latin text.
- **Dashboard Bridge Hardening (`dashboard/bridge/src/index.ts`, `db.ts`, `tail.ts`):** Rejected missing/empty and non-loopback `Host` headers (DNS rebinding mitigation), aligned IPv6 `[::1]` loopback origin handling (emitting SSE `Access-Control-Allow-Origin` only for valid loopback origins), preserved explicit nonexistent `explicitDir`, `AGENT_MEMORY_DIR`, `--dir <path>`, and `--dir=<path>` paths instead of falling back to another workspace, clamped `GET /api/records` `limit`/`offset`, validated `POST /api/approvals/:id/decision` (404 on unknown approval ID, 400 on non-string `operatorNotes`, 2000-char cap, pattern-only best-effort redaction of `operatorNotes`), guarded SSE writes against closed-socket errors, and cleaned up `LogTailer` intervals/watchers on shutdown.
- **Production Dependency Advisory Fixes (`package-lock.json`, `dashboard/bridge/package-lock.json`):** Bumped transitive `hono` (`4.13.17` → `4.13.28`, `GHSA-fchq-xxfc-3c5m`) and `dashboard/bridge` `semver` (`7.8.5` → `7.8.6`, `GHSA-rfgr-cjwv-66j6`), bringing `npm audit --omit=dev` to **0 vulnerabilities** across root, `dashboard/bridge`, and `dashboard/frontend`.

---

## [1.1.5] - 2026-12-07

### Added & Fixed

- **Unified Website Navigation Across All Endpoints (`web/`):** Standardized top announcement bar, sticky header geometry, `CoMemor v1.1.5` pill, GitHub star badge, CTA button, and consistent `Home` / `IDE Setup` / `Architecture` / `Team Cloud` links across `architecture.html`, `guides/ide-setup.html`, `waitlist.html`, `docs/*`, and `privacy-policy*`, removing retired `site.css`, `docs.js`, and duplicate `comemor-landing.html`.
- **Precision Anchor Scrolling & Smooth Scroll Choreography (`web/assets/home.js`, `web/assets/home.css`, `web/assets/shell.js`):** Fixed root overflow clipping conflicts so direct fragment navigation (such as `/#cost`) and nav jumps align cleanly below the sticky header, added damped wheel inertia with gentle edge magnetic settling, continuous liquid `#scrub` progress fills, and GPU-composited viewport depth parallax.
- **Release Readiness & Repository Hygiene (`v1.1.5`):** Synchronized `package.json` versions, runtime fallbacks (`src/cli/args.ts`, `dashboard/bridge`, `dashboard/frontend`), `web/index.html` JSON-LD `softwareVersion`, and release documentation across the workspace.

---

## [1.1.4] - 2026-12-07

### Added & Fixed

- **Memory Console UI/UX Redesign (`#17`):** Redesigned all 7 dashboard screens (`OverviewScreen`, `LiveFeedScreen`, `RecordBrowserScreen`, `RecordDetailDrawer`, `ExplainabilityScreen`, `ApprovalQueueScreen`, `SecurityAuditScreen`, `BenchmarkScreen`), shared UI primitives (`CopyButton`, `ErrorState`, `Metric`, `PageHeader`, `Section`), and formatting/event helpers in `dashboard/frontend`.
- **Policy & Approval Queue Risk Alignment (`#16`):** Aligned `dashboard/bridge/src/db.ts`, `ApprovalQueueScreen.tsx`, and `src/policy/commandPolicy.ts` on `riskLevel` / `riskReasons`, added `deny` decision support and safe handling of unknown risk levels, and expanded `tests/security/command-policy.test.ts` and `tests/security/dashboard-isolation.test.ts`.
- **Documentation & Release Hygiene:** Added CLI and Console screenshots (`docs/images/`), synced `README.md` and `docs/` with current bridge APIs and monochrome palette tokens, stabilized `tests/integration/dashboard-static-serving.test.ts` timeout under parallel CI load, and bumped all workspace packages to `v1.1.4`.

---

## [1.1.3] - 2026-12-06

### Added & Fixed

- **Interactive CLI Application & REPL (`src/cli/commands.ts`):** Added an interactive `stderr`-bound slash-command REPL for TTY sessions (`/help`, `/log [n]`, `/stats`, `/records [n]`, `/status`, `/dashboard`, `/clear`, `/version`, `/quit`, tab completion, Ctrl+C shutdown) using `PassThrough` transport separation only in TTY mode so non-TTY MCP hosts preserve raw `StdioServerTransport` untouched.
- **Monochrome Logo & Aligned Terminal UI (`src/cli/ui.ts`):** Synced the 19×59 `LOGO_ART` block emblem directly from `src/cli/ascii-art.txt` with a pure white-to-silver monochrome gradient (truecolor and 16-color fallbacks) and `59`-column aligned status frame.
- **`/log` & `/records` Fixes:** Fixed `parsePositiveLimit` and compact/spaced bracket handling so `/log [2]`, `/log[2]`, `/records [5]`, and plain numeric arguments all work seamlessly; wired `MemoryService.getVerificationSummaries()` into `/records` so verification statuses match `/stats` and event-store data; fixed `poisoningFlag` legacy `undefined` checks; and added control-character stripping before terminal output.
- **Dashboard Static Asset & Stale-Bridge Resilience (`dashboard/bridge/src/index.ts`, `src/cli/dashboardLauncher.ts`, `dashboard/frontend/src/App.tsx`):** Enabled dynamic `@fastify/static` `wildcard: true` resolution so rebuilt frontend bundles are served without stale-route MIME mismatches, set `Cache-Control: no-store` on `index.html`, returned strict `404` JSON on missing `/assets/*` or file extensions instead of `200 text/html`, added asset MIME readiness verification before reusing a shared bridge, and wrapped the Memory Console UI in `DashboardErrorBoundary`.
- **CI & Cross-Platform Lockfile Integrity:** Populated cross-platform `optionalDependencies` (`@esbuild/*`, `@rollup/rollup-*`, `@napi-rs/lzma-*`, `fsevents`) in `dashboard/frontend/package-lock.json` and isolated CI build/test steps across `.github/workflows/ci.yml`.

---

## [1.1.2] - 2026-12-06

### Added & Changed

- **Unified `npx comemor` CLI & Auto-Launched Dashboard:** Running `npx comemor` starts both the MCP stdio server and the bundled Memory Console (`dashboard/bridge/dist/bundle.cjs`) strictly on `127.0.0.1` (`4321` default with automatic port-conflict fallback and same-workspace reuse via `.agent-memory/dashboard.json`).
- **Terminal Identity & CLI Options:** Added custom block-art startup banner (`src/cli/ui.ts`, sourced from `src/cli/ascii-art.txt`) on TTY terminals, concise single-line `stderr` status for non-TTY MCP hosts, and flags `--no-dashboard`, `-p/--port`, `--dir`, `--repo`, `-v/--verbose`, `-V/--version`, and `-h/--help`.
- **Clean Stderr Startup:** Suppressed redundant `ExperimentalWarning: SQLite` and raw JSON debug spam during default runs while preserving `--verbose` diagnostics and `.agent-memory/logs.jsonl`.
- **Security & Dependency Updates:** Upgraded `fastify` (`5.12.8`), `@fastify/static` (`11.0.0`), `@fastify/cors` (`11.4.3`), and `react-router-dom` (`7.18.7`), resolved `cross-spawn` advisory in lockfiles, and removed unused `@modelcontextprotocol/inspector` and `playwright` dev dependencies.
- **Dashboard & Documentation Hygiene:** Updated dashboard UI header version, corrected `record_verification_outcome` naming across docs, removed empty Phase 1 scaffold files and duplicate/scratch documentation, and synchronized site/docs copy.

---

## [1.1.1] - 2026-11-26

### Fixed

- **Verification Confidence & Dashboard Provenance:** Connected `find_fix` trust scoring and metadata to event-store verification summaries, aligned provenance fields in the Memory Console, and added `tests/integration/waitlist.test.ts`.
- **Website & Waitlist Routes:** Added Cloudflare Worker asset/waitlist route handling (`firstName`, `lastName`, `/waitlist`, `/team-cloud`), security headers, SEO pages, and `llms.txt`.

---

## [Unreleased] — v1.1 Remediation (Phases 1–4 Baseline)

> Historical note preserving the v1.1 Phases 1–4 implementation summary (subsequently shipped in the `1.1.x` release line).

### Phase 4 — Context-Aware Risk Semantics & Environment Snapshots (F-04, F-05, X-02)

- **Context-Aware Command Risk Assessment:** `CommandPolicyEngine.assessRisk()` now returns concrete `riskReasons` for each command. `npx`/`bunx` → `high` (remote package download); `npm install`/`pnpm add`/`yarn add` → `medium` (lifecycle scripts); `npm run`/`pnpm run`/`yarn run` → `medium` (project scripts); `python <script.py>` → `medium` (arbitrary script); `go run` → `medium` (compiles and executes); `cargo build/check/run/test` → `medium` (build scripts + proc macros). All other allowlisted commands default to `low` with an explicit review note.
- **No "Sandboxed" / "Safe to Execute" Language:** These phrases are permanently removed from all `verifyFix` and `validateCommand` responses. Policy assessment is a proposal for review, not an execution authorization.
- **Environment Snapshot:** New `src/core/environment.ts` captures `EnvironmentSnapshot` at record time. Package manager is inferred in priority order: command binary > `package.json` `packageManager` field > lockfile presence > `'unknown'`. Never silently defaults to `'npm'`. All known lockfiles are SHA-256 hashed.
- **Tests:** 44 new unit tests (`environment.test.ts`); 20 new security tests (`phase4-risk-semantics.test.ts`).

### Phase 3 — High-Signal Retrieval, Explainability & Quality Benchmarks (F-02)

- **Diagnostic Signal Extraction:** `extractDiagnosticSignals()` in `src/core/diagnostics.ts` extracts error codes, file paths, stack frames, and relevant tokens from long logs before FTS5 query construction. Prevents irrelevant boilerplate from dominating retrieval.
- **Retrieval Explanation:** All `find_fix` matches now include a `RetrievalExplanation` field with `candidateSource` (`fts5_bm25` or `relational_scan`), `matchTokens`, `diagnosticSignals`, and `scoringFactors`.
- **Quality Benchmarks:** 7 integration tests in `retrieval-quality.test.ts` measure Recall@K, Precision@K, and MRR against labelled fixture corpus. Hard negatives (generic boilerplate) verified to produce no high-confidence matches.
- **Tests:** 11 new unit tests (`diagnostics.test.ts`); 7 new integration tests.

### Phase 2 — Canonical Storage Integrity, SQLite/FTS5 Transactions & Recovery (F-03, C-02, C-03, X-01, X-04)

- **Atomic FTS5 Transactions:** All JSONL appends and SQLite FTS5 index writes are executed in a single atomic transaction. Partial writes now roll back cleanly.
- **Corrupt-Line Recovery:** `records.jsonl` lines that fail JSON parsing are preserved as `{corruptedLineHash, raw}` entries rather than silently dropped. Recovery is logged and observable.
- **Reconciliation Metadata:** Index rebuild now records `{rebuiltAt, recordCount, corruptedLines}` in `.agent-memory/reconciliation.json`. Dashboard can read real state rather than assuming healthy when SQLite opens.
- **Cross-Process Locking:** `proper-lockfile` guards all JSONL mutations across multiple writer processes.
- **Tests:** 10 new tests across storage-integrity and reliability-recovery suites.

### Phase 1 — Verification Event Model & Honest Wilson Confidence (F-01, C-01)

- **Verification Event Store:** New `verification-events.jsonl` append-only event log. Each `record_verification_outcome` call appends a `{recordId, outcome, source, method, timestamp}` event. Duplicate attempts within a 5-minute window on the same record are rejected with an idempotency key.
- **Honest Wilson Score:** `calculateWilsonLowerBound()` now reads deduplicated events from `verification-events.jsonl` rather than the deprecated `verificationCount`/`successCount` fields in `records.jsonl`. Wilson scores are only populated when actual outcome events exist.
- **Source Labelling:** Outcomes are labelled `host_reported` or `human_reported`; never claimed as independently authenticated.
- **Tests:** 32+ unit and integration tests for event model, deduplication, Wilson math, and idempotency.

---

## [1.0.5] - 2026-11-08

### Security & Hardening (Phase 1 Audit Implementation)

- **Dependency Upgrades:**
  - Upgraded `@modelcontextprotocol/sdk` to pinned `1.32.2` (resolves 8 CVEs/GHSA advisories including ReDoS, memory exhaustion, unbounded batch lengths).
  - Upgraded `zod` to `4.6.7` (resolves GHSA-mrhx-c7xc-m3w5 constrained collection memory exhaustion).
  - Added `proper-lockfile@4.1.2` for cross-platform advisory file locking.
  - Eliminated all production-reachable vulnerabilities (`npm audit --omit=dev` reports 0 vulnerabilities).
- **XML Sanitization Envelope Hardening (F-17):**
  - Added `xmlEscape` utility escaping special characters (`<`, `>`, `&`, `"`, `'`) for all untrusted user data interpolated into `<untrusted_historical_memory>` envelopes (`command`, `explanation`, `suggested_commands`).
  - Added adversarial regression tests for closing tags, nested tags, and Unicode characters.
- **Approval Gate & Execution Safety (F-09):**
  - Removed arbitrary server-side command execution from `verify_fix`. Remediation execution is delegated to the host agent's native user-confirmation and execution mechanisms.
  - `verify_fix` operates in policy-validation mode, queuing approvals in `approvals-pending.jsonl` for operator auditability.
- **Cross-Process Advisory Locking:**
  - Hardened `JsonlStorage.append` with `proper-lockfile` cross-process locking and in-process write queue serialization.
  - Hardened approval queue mutations with cross-process locking.
- **Git Provenance Collection:**
  - Added `collectGitProvenance` recording HEAD commit SHA, branch, and dirty working-tree state at record creation time via `child_process.execFile` with fixed arguments (`shell: false`, 3s timeout, 4KB buffer cap).
  - Degrades gracefully if Git is unavailable or workspace is not a Git repository.
- **Accurate Pending Approvals Count:**
  - Replaced hardcoded `0` in `getStats()` with dynamic calculation counting unresolved IDs between `approvals-pending.jsonl` and `approvals-resolved.jsonl`.
- **Input Length Protections:**
  - Added strict `max()` constraints to Zod schemas (commands: 1024 chars, output: 128KB, explanation: 32KB, fix commands: max 20, tags: max 50).
- **Licensing & Specification Alignment:**
  - Project license is `GPL-3.0-only` (GNU General Public License v3). GPL permits commercial use and redistribution subject to copyleft requirements; it does not impose the network-use source-disclosure requirement found in AGPL-3.0.
  - Clarified supported MCP specification baseline as SDK 1.x / `2024-11-05` (SDK v2 / spec 2026-07-28 tracked separately in ADR-007).

---

## [1.0.0] - 2026-09-20

### Added

- **Production Readiness Audit:** Complete v1.0.0 production verification suite across documentation truth, security, reliability, scale, and cross-platform consistency (`docs/production-readiness-audit.md`).
- **Startup Environment Validation:** Added `validateStartupEnvironment` checking `AGENT_MEMORY_DIR` directory validity and `AGENT_MEMORY_REPO` non-empty constraint. Emits machine-readable JSON on `stderr` and exits code 1 on failure while preserving clean `stdout`.
- **Node.js Version Enforcement:** Added runtime check enforcing Node.js `>= 22.5.0` (required for native `node:sqlite DatabaseSync`). Emits structured error on `stderr` when executed on unsupported engines.
- **Cross-Platform Path Normalization:** Enhanced `normalizeOutput` to canonicalize Windows drive letters (`C:\` -> `C:/`), relative prefixes (`.\` -> `./`), and path backslashes to forward slashes. Produces byte-for-byte identical fingerprints across Windows and POSIX.
- **Homoglyph Normalization:** Implemented `HOMOGLYPH_MAP` and `canonicalizeHomoglyphs` in `poisonDetector.ts` mapping Cyrillic and Greek lookalikes to Latin equivalents and stripping zero-width spaces before heuristic analysis.
- **Command Policy Hardening:** Added strict argument path containment blocking workspace escapes via absolute paths or `--flag=value` syntax. Hardened `hasResolvedApproval` with per-line JSON recovery and approval ID to command binding.
- **Graceful Shutdown:** Added `shutdown` function handling `SIGINT` and `SIGTERM` to finalize open SQLite connections and flush logs.
- **Scale Benchmarks:** Added `scripts/scale-benchmark.ts` evaluating performance at 100, 1,000, and 10,000 records. Verified exact lookup p95 is 25.08 ms at 1k and 128.10 ms at 10k records.
- **Packaging & CI:** Added npm metadata (`bin`, `files`, `repository`), GitHub Actions CI workflow, `SECURITY.md`, and `CONTRIBUTING.md`.

---

## [0.8.0] - Phase 8: Benchmark & Evaluation

- Built deterministic evaluation harness with 6 real-world fault scenarios (dependency mismatch, TypeScript compilation error, missing env var, port collision, test assertion failure, platform path separator).
- Implemented automated comparative baselines B0 (no memory), B1 (exact only), B2 (exact + fuzzy), and B3 (full system with staleness).
- Applied non-parametric Wilcoxon signed-rank paired hypothesis testing ($W^+$, two-tailed $p$-values) and rank-biserial effect sizes ($r$).

---

## [0.7.0] - Phase 7: Integration and UX

- Added MCP prompt `agent_memory_safe_workflow` outlining the safe 8-step repair workflow.
- Added `memory://records/{id}` MCP resource template and recent resource enumeration.
- Aligned `list_memory_stats` tool output with the Memory Console overview contract.
- Published operator user guide and MCP host integration manuals (`docs/user-guide.md`, `docs/mcp-host-config.md`).

---

## [0.6.0] - Phase 6: Memory Console Dashboard

- Built `dashboard-bridge` Node service using Fastify, strictly isolated and bound to `127.0.0.1`. Enforces read-only SQLite queries and append-only operator decision logging.
- Built `dashboard-frontend` React + Vite console featuring seven views: Overview, Live Activity Feed, Record Browser & Detail, Retrieval Explainability, Approval Queue, Security Audit, and Benchmark Results.
- Added static AST isolation tests proving bridge cannot import or execute shell processes.

---

## [0.5.0] - Phase 5: Retrieval Poisoning Defenses

- Designed and verified 7 heuristic prompt injection detectors (imperative injection, authority override, system prompt delimiters, exfiltration URLs, code fence smuggling, zero-width characters, homoglyphs).
- Implemented untrusted data wrapping via `<untrusted_historical_memory>` envelopes with explicit `<warning>` delimiters.
- Added quarantine flagging (`is_quarantined = true`), quarantine audit reasons, and provenance-weighted trust decay.

---

## [0.4.0] - Phase 4: Policy Validation & Approval Queue

- Implemented `verify_fix` tool for safe repair validation.
- Built `CommandPolicyEngine` enforcing strict binary allowlist (`npm`, `cargo`, `vitest`, etc.) and permanently disallowing destructive commands (`rm`, `sudo`, `git reset --hard`).
- Implemented two-tier human operator approval queue via `.agent-memory/approvals-pending.jsonl` and `.agent-memory/approvals-resolved.jsonl`.

---

## [0.3.0] - Phase 3: Fuzzy Matching & Output Normalization

- Implemented versioned output normalizer v1 stripping volatile runtime noise (ISO timestamps, UUIDs, memory addresses, durations, temp paths).
- Built token-overlap and Levenshtein similarity ranking with configurable confidence thresholds.
- Dynamic Wilson score interval confidence calculation for historical records.

---

## [0.2.0] - Phase 2: Core Vertical Slice

- Implemented `record_failure` and `find_fix` MCP tools.
- Deterministic SHA-256 fingerprinting of normalized errors.
- Two-layer credential redaction engine: deterministic regex for known API keys plus Shannon entropy gating ($H(X) \ge 4.5\text{ bits/char}$).
- Hybrid storage engine: authoritative append-only `records.jsonl` with SQLite `index.db` secondary search cache.

---

## [0.1.0] - Phase 1: Architecture & Foundations

- Initial architecture specifications, ADR-001 through ADR-007.
- Zod schema validation contracts for MCP tools and data types.
- Stdio channel invariant enforcement (zero `stdout` pollution, JSON-RPC framing strictly preserved).
