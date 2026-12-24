# Final Release Readiness Audit — CoMemor v1.2.0

## 1. Executive Summary

**Status: Release ready with minor known limitations** (prepared locally; **not** tagged, pushed, or published).

All 43 test suites (497 tests), root and dashboard subpackage typechecks, ESLint checks, Prettier format checks, production builds, `npm pack --dry-run`, an isolated tarball install smoke test (including live `.agent-memory/` → `.comemor/` migration, pure JSON-RPC `initialize`, `verify_fix` metacharacter denial, `pending_approval` `parsed.args` redaction for spaces/escaped quotes, `--node-o` prefix denial, and `bun -ir` denial), SPDX header checks (`141` files), production license checks (`111` root + `72` bridge + `53` frontend), `quick_validate.py` (`Skill is valid!`), and production `npm audit --omit=dev` (**0 vulnerabilities** across all three packages) pass.

No critical or unresolved high-severity defects remain in CoMemor's first-party code or production dependency graphs. Remaining items are documented transparently below: dev-only `vitest@3.2.7`/`tinypool` advisories (excluded from the published npm package, deferred to a separate PR to avoid a breaking `vitest@5.x` upgrade in this release), documented heuristic/best-effort boundaries in redaction and poisoning detection, unverified upstream `skills.sh` indexing (since nothing has been pushed), and single-platform (Windows 11 / Node 24.11.0) local execution (Linux/macOS/Node 22 require GitHub Actions CI after push).

---

## 2. Repository State

| Field | Value |
|---|---|
| Repository root | `c:\Users\prasa\Projects\agent-memory-mcp\agent-memory-mcp` |
| Starting checked-out branch | `feature/home-v3-readme` (`40e34af37219ea5737ef847262f56858348a19b1`, already merged into `origin/main` via PR `#49`) |
| Local `main` | `48d0e681a09026f3b961541e2942221ef8db77ac` (17 commits behind `origin/main`; left untouched) |
| Remote `origin/main` HEAD | `d0d121c33913407cdfc254d52c9aa712fb3e6945` (verified read-only via `git ls-remote origin refs/heads/main`) |
| Working branch created | `chore/release-audit-prep` branched from `origin/main` (`d0d121c`) |
| Pre-existing untracked files preserved | `.agents/`, `.claude/`, `skills-lock.json` (plus ignored `.agent-memory/`, `comemor-home-v3.tgz`, `comemor-readme.tgz`) |
| Upstream pushes / tags / publications | **None.** No `git push`, `git tag`, `npm publish`, or GitHub release creation occurred. |
| Local commit | Recorded on `chore/release-audit-prep` (review-hardening commit atop `9b78b41`; see `git log -1` for final commit SHA). |

Note: We did not switch/modify `main` or `feature/home-v3-readme`. All audit changes sit on `chore/release-audit-prep`, based directly on `origin/main` (`d0d121c`), which includes all merged contributor PRs (`#42`, `#55`, `#48`, `#47`, `#49`, `#41`, `#30`, `#32`, `#36`, `#39`).

---

## 3. Audit Results

Audit methodology: Direct manual source-first review of all first-party files across `src/`, `dashboard/bridge/src/`, `dashboard/frontend/src/`, `scripts/`, and relevant `tests/` and `docs/`, guided by the installed `security-audit` skill's methodology and threat-boundary rules (`advise.cjs` recommended 71 orchestrated subagents, which is unnecessary and unavailable for this ~28-file `src/` codebase inside a non-delegating worker).

- **Architecture & Core Invariants:** Preserved all 10 invariants: deterministic SHA-256 fingerprinting (no embeddings/vectors), JSONL source of truth with rebuildable SQLite FTS5 index, advisory non-executing `verify_fix` (`executedByServer: false`, `requiresHostConfirmation: true`), untrusted-memory XML envelopes and 7 heuristic detectors, layered secret redaction, zero `stdout` pollution, and latest-decision-wins approval log evaluation.
- **MCP Implementation (`src/server.ts`, `src/schemas/`):** 5 tools (`record_failure`, `find_fix`, `verify_fix`, `list_memory_stats`, `record_verification_outcome`), 1 prompt (`agent_memory_safe_workflow`), and `memory://records/{id}` resources. Fixed `allowApprovalQueue: false` being ignored, added `maxLength` parity to `VERIFY_FIX_SCHEMA` and `LIST_MEMORY_STATS_SCHEMA`, added `format: 'date-time'` to `reportedAt`, and updated `SAFE_WORKFLOW_TEXT` step 7 to reference `record_verification_outcome`. Note: `ReadResourceRequestSchema` returns raw JSON records (documented as untrusted in `skills/comemor/references/tool-reference.md`); SDK remains `1.32.2` (protocol `2024-11-05`) per ADR-007.
- **Storage & Concurrency (`src/storage/`, `src/core/memoryDir.ts`):** PR `#55` append-mode creation verified. Found and fixed missing file recreation in `VerificationEventStore.append()`, a TOCTOU race in `recordVerificationOutcome` via atomic locked `appendIfNew()` (including `repositoryId` matching), and a concurrent startup rename race in `resolveDefaultMemoryDir()` (re-checks `targetDir` in `catch` so a second process never recreates an empty `.agent-memory/`). Added `resolveDefaultMemoryDir()` for `.comemor/` default + automatic `.agent-memory/` rename migration with safe no-data-loss fallback. Fixed `MemoryService.getStats()` latest-outcome counting.
- **Retrieval & Ranking (`src/core/diagnostics.ts`, `src/core/match.ts`, `src/core/staleness.ts`):** PR `#42` per-query batching and PR `#41` lockfile hash unification verified. Fixed `extractCommandFamily()` splitting quoted Windows paths containing spaces and stripped `\0` in `buildFts5Query()`. No semantic/embedding retrieval introduced.
- **Command Policy & Approvals (`src/policy/commandPolicy.ts`, `src/core/memoryService.ts`):** PR `#30`, `#45`/`#48`, and `#46`/`#47` verified. Confirmed and fixed: `verify_fix` redacting commands *before* policy validation (allowing `;` / `$(...)` inside quoted env assignments), unredacted `parsed.args` in `pending_approval` (`dryRun: false`) responses, post-tokenization secret leakage in `parsed.args` when quoted env values contain spaces or escaped quotes (fixed via shared `redactCommandArg()`), unredacted `input.command` debug logging in `MemoryService.recordFailure()`, NUL bytes (`\0`), attached inline-code flags, short-option clusters (including `bun -ir`/`-xr`), stdin (`python3 -`, `bun -`), `bun`/`node` preload flags (`-p`/`--print`/`-r`/`--preload`/`--require`/`--import`/`--loader`/`--experimental-loader`), `--node-options` (including npm prefix abbreviations `--node-o`..`--node-option` and nested `--node-options`) preload/eval/config/inspect/report/test-reporter/network-imports/policy/security-revert/localstorage-file/prof/URL/`file:`/path-escaping vectors, out-of-workspace and shell-expanded binary paths (`~/bin/npm`, `$HOME/bin/npm`, `%USERPROFILE%\bin\npm.cmd`), attached short-flag paths, home/shell expansions, same-drive Windows drive-relative `C:secret.txt`, `file:` escapes (`file:../outside`, `file:/etc/passwd`), and VCS shorthand/SCP specs (including `--flag=value`). Fixed `go test ./...` / `..foo` false positive, elevated risk ratings (skipping Cargo `+toolchain` selectors and leading value-taking flags including `--yes`, `--dir`, `--cwd`, `--prefix`, `-C`, `--package`, `--store-dir`, `--logs-dir`, `--env-file`, `--script-shell`, `--node-options` and its prefixes) for `npm x`/`pnpm dlx`/`yarn dlx`/`bun x`/`cargo install`/`go test -exec` (`high`) and `npm pkg set`/`npm exec`/`pnpm exec`/`yarn exec`/`bun exec`/`python -m<mod>`/non-blocked `--node-options`/npm-family `--script-shell` (`medium`), treated `approvalId: ""` as mismatch, and removed unreachable `return false;`.
- **Redaction (`src/core/redact.ts`):** Confirmed and fixed missing coverage for `github_pat_`, `Authorization: Basic`/`Digest`/`Token`/`ApiKey`, `Proxy-Authorization`, `X-Api-Key`, JSON credential fields (including escaped quotes and `db_password`, `authorization`, `x-api-key`, `secretKey`, `sessionToken`, `bearerToken`, `aws_secret_access_key`), escaped quotes inside quoted env secret assignments (`DB_PASSWORD="foo\"bar"` and `'foo\'bar'`, non-backtracking), suffixed env secrets (`DB_SECRET_KEY`, `AUTH_TOKEN_VALUE`, `AWS_SECRET_ACCESS_KEY`), truncated PEM keys, unbounded Tier 2 entropy matching (`{20,}`), non-greedy `Basic` matching inside JSON strings, and `@` inside URI passwords (without false-positiving `http://localhost:3000/foo@bar`). Reordered `ANTHROPIC_KEY_REGEX` ahead of `OPENAI_KEY_REGEX`. Added `redactSensitiveData()` on `evidenceRef` in `recordVerificationOutcome` and pattern-only best-effort redaction on dashboard `operatorNotes`. Verified 128 KB adversarial input completes well under 1.5 s.
- **Trust & Poisoning (`src/core/poisonDetector.ts`):** Added uppercase Cyrillic and Greek confusable homoglyphs, mapped Cyrillic palochka (`\u04CF`), and added BiDi isolate characters (`\u2066-\u2069`) to `ZERO_WIDTH_REGEX` and `canonicalizeHomoglyphs()` while keeping pure non-Latin text unflagged.
- **Dashboard Bridge & Frontend (`dashboard/`):** Strict `127.0.0.1` binding, read-only SQLite, and zero `child_process` references verified (no `dangerouslySetInnerHTML`/`innerHTML`/`eval` in frontend). Rejected missing/empty and non-loopback `Host` headers (DNS rebinding guard), aligned IPv6 `[::1]` loopback origin handling (emitting SSE `Access-Control-Allow-Origin` only for valid loopback origins), preserved explicit nonexistent `explicitDir`, `AGENT_MEMORY_DIR`, `--dir <path>`, and `--dir=<path>` paths (ignoring empty/whitespace values) instead of falling back to another workspace, clamped `GET /api/records` `limit`/`offset`, validated `POST /api/approvals/:id/decision` (404 on unknown ID, 400 on non-string `operatorNotes`, 2000-char cap, pattern-only best-effort redaction), guarded SSE writes, closed `LogTailer` intervals/watchers on shutdown, fixed `BridgeStorage.getStats()` latest-outcome counting, fixed `record_failure_success` tool-name typos in `OverviewScreen.tsx`, `RecordBrowserScreen.tsx`, and `LiveFeedScreen.tsx`, and added `.comemor/` + `.agent-memory/` support in `findMemoryDir()` and `workspaceNameFromMemoryDir()`.
- **Dependencies (`npm audit` & `scripts/check-licenses.mjs`):**
  - Root (`--omit=dev`): **0 vulnerabilities** (`hono` updated `4.13.17` → `4.13.28` to resolve `GHSA-fchq-xxfc-3c5m`).
  - Root (all deps, dev-only): 8 advisories (`6` moderate `@vitest/coverage-v8`/`@vitest/mocker`/`glob`/`minimatch`/`semver`/`test-exclude`, `2` critical `tinypool <=2.1.1`/`vitest` via `vitest@3.2.7` — deferred to a separate PR for the breaking `vitest@5.x` upgrade).
  - `dashboard/bridge` (all deps & `--omit=dev`): **0 vulnerabilities** (`semver` updated `7.8.5` → `7.8.6` to resolve `GHSA-rfgr-cjwv-66j6`).
  - `dashboard/frontend` (`--omit=dev`): **0 vulnerabilities**.
  - Production license check (`node scripts/check-licenses.mjs`): **PASS** (`111` root, `72` bridge, `53` frontend production packages scanned; compound `MIT AND ISC` on `victory-vendor@36.9.2` accepted).
- **Packaging (`package.json`, `npm pack`):** `comemor@1.2.0` packs 135 files (1.1 MB packed, 4.0 MB unpacked), containing `dist/`, `dashboard/bridge/dist/`, `dashboard/frontend/dist/`, `README.md`, `LICENSE`, `CHANGELOG.md`. Zero secrets, zero `reports/`, zero `.agents/`, zero `.agent-memory/`/`.comemor/`. Deliberately excluded `skills/` from the npm tarball (see Section 7).

---

## 4. Security Findings

| Finding | Severity | Evidence | Fix | Status |
|---|---|---|---|---|
| `verify_fix` redacted `input.command` before calling `validateCommand()`, allowing `;` / `$(...)` inside quoted env assignments to return `dry_run_allowed`; `pending_approval` returned unredacted `parsed.args`; de-quoted env values with spaces/escaped quotes leaked trailing tokens in `parsed.args` (both `dry_run_allowed` and `pending_approval`); `recordFailure()` debug-logged raw `input.command` | **High** | Confirmed live (`npm run build DB_PASSWORD="x; rm -rf /"` → `dry_run_allowed`; `verifyFix('npm run build DB_PASSWORD="my secret"', true)` leaked `secret`; `verifyFix('npm run build DB_PASSWORD="foo\\" bar baz"', false)` leaked `bar baz`) | `src/core/memoryService.ts`, `src/core/redact.ts`, `src/policy/commandPolicy.ts`: evaluate raw command first, redact `proposedCommand`, `parsed.args` via `redactCommandArg()` in both `dry_run_allowed` and `pending_approval`, queued audit entries, and `record_failure_start` debug log | Fixed & verified |
| Python/Bun inline code, stdin, and preload bypasses (`-cprint(1)`, `-uc`, `-Ic`, `-Bc`, `-`, `bun -`, `bun -ir`, `bun -xr`, `-e"..."`, `-p`, `--print`, `-pe`, `-r`, `--preload`, `--require`, `--import`, `--loader`, `--experimental-loader`) and NUL bytes | **High** | Confirmed via live repro against `dist/policy/commandPolicy.js` (`ALLOW [low]`) | `src/policy/commandPolicy.ts`: `\0` in `FORBIDDEN_SHELL_PATTERNS`, option parsing before `--`, cluster walking (including `r` in Bun short clusters), stdin `-`, `-e`/`-p`/`-r`/`--require`/`--import`/`--loader` variants; regression tests in `tests/security/audit-hardening.test.ts` | Fixed & verified |
| Out-of-workspace and shell-expanded binary paths (`/tmp/evil/npm`, `../bin/npm`, `\\host\share\npm.exe`, `~/bin/npm`, `$HOME/bin/npm`, `%USERPROFILE%\bin\npm.cmd`), attached short-flag paths (`tsc -p/etc/passwd`), home/shell expansion, same-drive Windows drive-relative (`C:secret.txt`), `file:` escapes (`file:../outside`, `file:/etc/passwd`), and VCS shorthand/SCP specs (including `--flag=value`) | **High** | Confirmed via live repro against `dist/policy/commandPolicy.js` | `src/policy/commandPolicy.ts`: `rawBinary` expansion & containment, attached short-flag extraction, `file:` prefix stripping, expansion rejection, drive-relative check in `isOutsideWorkspace()`, VCS/SCP rejection on raw arg and post-`=` values | Fixed & verified |
| Concurrent legacy `.agent-memory/` → `.comemor/` rename race could recreate an empty `.agent-memory/` directory | **Medium** | Confirmed via simulated `ENOENT` post-rename race (`usedLegacyFallback: true`) | `src/core/memoryDir.ts`: re-check `fs.existsSync(targetDir)` in `catch` before falling back | Fixed & verified |
| Missing/empty or non-loopback `Host` header validation on loopback dashboard bridge (DNS rebinding exposure), IPv6 `[::1]` CORS mismatch, and cross-workspace fallback from nonexistent `explicitDir`, `AGENT_MEMORY_DIR`, or `--dir` | **Medium** | `dashboard/bridge/src/index.ts`: empty `Host` returned `200`; nonexistent `explicitDir`/`AGENT_MEMORY_DIR`/`--dir` fell through to parent workspaces | Reject missing/empty and non-loopback `Host` (`403`, verified via raw TCP socket), include `[::1]` in `LOOPBACK_ORIGIN_RE`, resolve non-empty `explicitDir`, `AGENT_MEMORY_DIR`, and `--dir` directly, emit SSE ACAO only for loopback origins | Fixed & verified |
| `POST /api/approvals/:id/decision` accepted unknown approval IDs, unbounded non-string `operatorNotes`, and unredacted tokens in `operatorNotes` | **Medium** | `dashboard/bridge/src/index.ts`, `db.ts`: appended orphan entries and raw GitHub token | Validate `id` (`<= 128`), `operatorNotes` string type & 2000-char cap, pattern-only best-effort redaction in `db.ts`, return `404` when pending approval not found | Fixed & verified |
| TOCTOU race in `recordVerificationOutcome` idempotency check + append | **Medium** | `src/core/memoryService.ts`: separate `checkIdempotency()` then `await append()` | Added atomic locked `VerificationEventStore.appendIfNew()` (also checking `repositoryId`); verified with concurrent `Promise.all` test | Fixed & verified |
| Secret redaction gaps (`Authorization: Basic`/`Digest`/`Token`/`ApiKey`, `X-Api-Key`, JSON credential fields incl. escaped quotes & `db_password`/`authorization`/`x-api-key`/`secretKey`, escaped quotes in quoted env secrets, `AWS_SECRET_ACCESS_KEY`, suffixed env secrets, `github_pat_`, truncated PEM, `@` in URI password, >128-char entropy tails, `Basic` swallowing JSON, unredacted `evidenceRef`) | **Medium** | Confirmed via live repro against `dist/core/redact.js` and source inspection (`ENV_SECRET_ASSIGNMENT_REGEX`) | Extended `src/core/redact.ts` (including non-backtracking escaped-quote handling in quoted env values), redacted `evidenceRef` in `src/core/memoryService.ts` | Fixed & verified |
| Uppercase Cyrillic/Greek mixed-script homoglyphs and BiDi isolates (`\u2066-\u2069`) bypassed `poisonDetector.ts` | **Medium** | `detectPoisoning('SYSTEM \u041eVERRIDE')` and `detectPoisoning('normal\u2066override\u2069 text')` returned `CLEAN` | Added uppercase confusables, mapped `\u04CF`, added `\u2066-\u2069` to `ZERO_WIDTH_REGEX` & `canonicalizeHomoglyphs()` (pure non-Latin still clean) | Fixed & verified |
| Package-manager remote-exec aliases (`npm x`, `pnpm dlx`, `yarn dlx`, `bun x`), `cargo install`, `go test -exec`, `npm pkg set`, `yarn exec`, `bun exec`, attached `python -m<mod>`, `--node-options` (incl. npm prefix abbreviations `--node-o`..`--node-option`, nested `--node-options`, `--preload`, `--test-reporter`, `--experimental-network-imports`, `--experimental-policy`, `--security-revert`, `--report-dir*`, `--localstorage-file`, `--prof`, remote URLs, and `file:` escapes), and leading-flag/toolchain bypasses (`npm --yes x`, `npm --package evil x`, `npm --node-o ... x`, `npm --script-shell sh x`, `cargo +nightly install`, `pnpm --store-dir ./store dlx`, `npm --logs-dir ./logs x`, `bun --env-file .env x`, `pnpm --dir . dlx`, `go -C . test -exec=...`) under-rated or unblocked | **Medium** | Confirmed via live repro (`ALLOW [low]` / `ALLOW [medium]`) and source inspection (`npm config get node-options` confirmed prefix expansion) | Updated `VALUE_TAKING_LEADING_FLAGS`, added `isNodeOptionsFlagName()`, `hasScriptShellFlag()`, `isRemoteUrlOrVcsSpec()`, `validateNodeOptionsValue()` (`file:` stripping, URL/VCS rejection, expanded blocked flags, nested flag rejection), Cargo `+toolchain` skipping in `findSubcommand()`, and elevated `cargo install` to `high` | Fixed & verified |
| Transitive `semver@7.8.5` ReDoS advisory in `dashboard/bridge` (`GHSA-rfgr-cjwv-66j6`) | **Medium** | `npm --prefix dashboard/bridge audit --omit=dev` | Updated `semver` `7.8.5 → 7.8.6` in `dashboard/bridge/package-lock.json` | Fixed & verified (`0` vulns) |
| Transitive `hono@4.13.17` advisory in root prod graph (`GHSA-fchq-xxfc-3c5m`) | **Low** | `npm audit --omit=dev` | Updated `hono` `4.13.17 → 4.13.28` in `package-lock.json` | Fixed & verified (`0` vulns) |
| Dev-only `vitest@3.2.7` / `tinypool <=2.1.1` / `@vitest/mocker` / `glob` / `minimatch` advisories | **Critical (dev-only)** | `npm audit` (not shipped in published package; breaking fix requires `vitest@5.x`) | Deferred to a separate PR to avoid breaking test-runner churn in `v1.2.0`; excluded from published npm package | Deferred (Tracked) |
| `verifyFix` ignored `allowApprovalQueue: false`; `hasResolvedApproval` treated `approvalId: ""` as wildcard | **Low** | `src/core/memoryService.ts`, `src/policy/commandPolicy.ts` | Honored `allowApprovalQueue: false`, changed check to `approvalId !== undefined` | Fixed & verified |
| CLI `stripControlChars` missed C1 (`0x80-0x9F`) & BiDi overrides; `/log` read entire `logs.jsonl` | **Low** | `src/cli/commands.ts` | Expanded control-char stripping and capped `/log` read to trailing 256 KB | Fixed & verified |
| `GET /api/records` missing `limit`/`offset` clamping; SSE `reply.raw.write` unguarded | **Low** | `dashboard/bridge/src/index.ts` | Clamped `limit` `[1, 1000]` / `offset >= 0`; wrapped SSE writes | Fixed & verified |
| POSIX single-quote trailing-backslash edge case in `ENV_SECRET_ASSIGNMENT_REGEX` (`DB_PASSWORD='C:\' DB_TOKEN='mysecret'` leaks `mysecret'`) and URL query parameters / percent-encoded tokens / whitespace-split secrets / short keys / unlabeled hex-only secrets evade redaction; bridge `operatorNotes` uses pattern-only redaction | **Informational** | `tests/security/adversarial-redaction.test.ts` (explicitly tracked known limitation) + live probe (`DB_PASSWORD='C:\' DB_TOKEN='mysecret'` → `DB_PASSWORD=[REDACTED_ENV_SECRET]mysecret'`); kept `\'` escaping so `DB_PASSWORD='foo\'bar'` stays redacted | Preserved test unchanged; documented in `docs/limitations.md`, `docs/threat-model.md`, and `skills/comemor/references/security.md` | Documented |
| `dashboard/bridge/src/index.ts` exposes unauthenticated loopback HTTP without CSRF token (mitigated partially by JSON Content-Type CORS preflight + `Host` check) | **Informational** | `127.0.0.1` loopback boundary; any local OS user process can call endpoints | Documented in `docs/threat-model.md` and `skills/comemor/references/security.md` | Documented |
| `dashboard/bridge/src/db.ts` reads `parsed.staleness?.isStale` (never persisted) and falls back to `verifiedCount / total` when no Wilson scores exist | **Informational** | `dashboard/bridge/src/db.ts` lines 297, 308 | `OverviewScreen` already labels stale count as evaluated at retrieval time; noted for future improvement | Documented |
| `go test ./...` and `..foo` falsely rejected as workspace escape; `extractCommandFamily` broke on quoted Windows paths with spaces; `getStats()` counted passed-then-failed as passed; doc drift (`5-minute` window, `64KB`, `reconciliation.json`, fingerprint formula, `record_failure_success`) | **Informational / Bug** | Reproduced live & confirmed in source | Fixed in `commandPolicy.ts`, `match.ts`, `memoryService.ts`, `db.ts`, `OverviewScreen.tsx`, `server.ts`, `README.md`, `docs/` | Fixed & verified |

---

## 5. Testing and Verification

Executed locally on Windows (`win32`), Node.js `v24.11.0`, npm `11.6.1`.

| Check | Result | Details |
|---|---|---|
| Root unit, integration, security & E2E tests (`npm run check`) | **PASS** | `43 passed (43)` test files, `497 passed (497)` tests (45.64 s) |
| Typecheck (root, bridge, frontend) | **PASS** | `tsc -p tsconfig.test.json --noEmit`, bridge `tsc --noEmit`, frontend `tsc --noEmit` — 0 errors |
| Lint (root, bridge, frontend) | **PASS** | ESLint across `src`/`tests`, `dashboard/bridge/src`, `dashboard/frontend/src` — 0 errors, 0 warnings |
| Formatting (root, bridge, frontend) | **PASS** | Prettier checks passed across all 3 packages |
| Production build (`npm run build:all` + bridge `build`) | **PASS** | Root `tsc`, `dashboard/bridge/dist/bundle.cjs` (2.3 MB), bridge `tsc`, `dashboard/frontend/dist/` (`index.html`, JS 389.15 kB, CSS 26.62 kB) |
| Package dry run (`npm pack --dry-run`) | **PASS** | `comemor@1.2.0`, 135 files, 1.1 MB packed / 4.0 MB unpacked (`1,079,583` bytes packed / `3,963,355` bytes unpacked) |
| Isolated tarball install & live migration smoke test | **PASS** | Installed `comemor-1.2.0.tgz` in isolated temp consumer; verified `comemor.cmd --version` (`CoMemor v1.2.0`), live `.agent-memory/` → `.comemor/` rename preserving `rec_smoke0000001`, pure JSON-RPC `initialize`, `verify_fix` denying `DB_PASSWORD="x; rm -rf /"`, `pending_approval` `parsed.args` redaction on `DB_PASSWORD="foo\\" bar baz"`, `--node-o="--require=./evil.js"` denial, and `bun -ir ./evil.js` denial (`SMOKE_ALL_OK=true`) |
| SPDX header check (`node scripts/check-spdx.mjs`) | **PASS** | `SPDX header check passed: 141 first-party source files verified.` |
| Cross-platform CI (`ubuntu`, `windows`, `macos` × Node `22.x`, `24.x`) | **Unverified locally** | Matrix exists in `.github/workflows/ci.yml`; local run was Windows / Node `24.11.0` only; GitHub Actions has not yet run on `chore/release-audit-prep` |
| Dependency audit (`npm audit --omit=dev`) | **PASS** | Root prod: **0** vulnerabilities (`hono@4.13.28`); bridge all & prod: **0** vulnerabilities (`semver@7.8.6`); frontend prod: **0** vulnerabilities. Root dev-only: 8 (`6` moderate, `2` critical `tinypool`/`vitest@3.2.7`) |
| Production license check (`scripts/check-licenses.mjs`) | **PASS** | `111` root, `72` bridge, `53` frontend production packages scanned; all allowed (`victory-vendor@36.9.2`: `MIT AND ISC` accepted) |
| Skill validation (`quick_validate.py skills/comemor`) | **PASS** | Printed `Skill is valid!` |

---

## 6. Changes Made

- **`src/core/memoryDir.ts` (new):** Canonical `.comemor` directory constant and `resolveDefaultMemoryDir()` with safe `.agent-memory` rename migration, conflict preservation when both exist, symlink/non-directory guard, and rename-failure fallback (never creates an empty `.comemor/`). Regression suite: `tests/unit/memoryDir.test.ts` (8 tests).
- **`src/server.ts`:** Wired `resolveDefaultMemoryDir()` (`migrate: true` only when `--dir` and `AGENT_MEMORY_DIR` are unset, printing migration notices to `stderr`), updated `SAFE_WORKFLOW_TEXT` paths and step 7 (`record_verification_outcome`).
- **`src/policy/commandPolicy.ts`:** Defaulted `memoryDir` via `resolveDefaultMemoryDir(..., { migrate: false })`; redacted `parsed.args` via `redactCommandArg()` in both `dry_run_allowed` and `pending_approval` responses (handling de-quoted spaces/escaped quotes in env assignments); added `--package`, `--store-dir`, `--logs-dir`, `--env-file`, `--script-shell`, `--node-options`, and `--node-option` to `VALUE_TAKING_LEADING_FLAGS`; matched npm `--node-options` prefix abbreviations (`--node-o`..`--node-option`) via `isNodeOptionsFlagName()`; blocked preload/eval/config/inspect/report/test-reporter/network-imports/policy/security-revert/localstorage-file/prof/nested-`--node-options`/URL/`file:`/path-escaping vectors inside `--node-options` (and elevated remaining `--node-options` and npm-family `--script-shell` to `medium`); skipped Cargo `+toolchain` selectors in `findSubcommand()`; elevated `cargo install` to `high`; fixed inline-code/option-cluster (including `bun -ir`/`-xr`)/stdin/preload bypasses (preserving existing `-e/--eval` message), `rawBinary` containment, attached short-flag paths, shell/home expansion, same-drive `C:secret.txt`, VCS/SCP specs, `go test ./...`/`..foo` false positive, risk elevations, empty `approvalId` mismatch, and unreachable `return false;`. Regression suite: `tests/security/audit-hardening.test.ts` + updated `.comemor` expectations in `tests/security/command-policy.test.ts`.
- **`src/core/redact.ts`:** Added `github_pat_`, `Authorization: Basic`/`Digest`, `Proxy-Authorization`, JSON credential fields, escaped quotes inside quoted env secret assignments (non-backtracking), shared `ENV_SECRET_KEY_BODY` + `redactCommandArg()` for post-tokenization env-secret arguments, suffixed env keys, truncated PEM keys, safer URI password matching, and `ANTHROPIC_KEY_REGEX` ordering. Regression tests in `tests/security/audit-hardening.test.ts` (including 128 KB and unclosed-backslash latency checks).
- **`src/core/poisonDetector.ts`:** Added uppercase Cyrillic and Greek homoglyphs to `HOMOGLYPH_CHARS` / `HOMOGLYPH_MAP`.
- **`src/storage/verificationEvents.ts`:** Recreated deleted file with `flag: 'a'` in `append()`, added atomic locked `appendIfNew()` eliminating TOCTOU race.
- **`src/core/memoryService.ts`:** Redacted `input.command` before `record_failure_start` debug logging, honored `allowApprovalQueue: false`, redacted `evidenceRef`, switched `recordVerificationOutcome()` to `appendIfNew()`, fixed `getStats()` latest-outcome counting.
- **`src/core/match.ts` & `src/core/diagnostics.ts`:** Fixed quoted Windows binary paths in `extractCommandFamily()` and stripped `\0` in `buildFts5Query()`.
- **`src/schemas/toolSchemas.ts`:** Added `maxLength` to `VERIFY_FIX_SCHEMA` / `LIST_MEMORY_STATS_SCHEMA` and `format: 'date-time'` to `reportedAt`.
- **`src/cli/args.ts`, `src/cli/commands.ts`, `src/tools/verifyFix.ts`, `src/core/logger.ts`:** Updated version fallback (`1.2.0`) and `.comemor` copy; hardened `stripControlChars()` (C1 + BiDi) and bounded `/log` reads to 256 KB.
- **`dashboard/bridge/src/index.ts`, `db.ts`, `tail.ts`:** Added `.comemor` discovery with read-only `.agent-memory` fallback, resolved nonexistent `explicitDir`/`AGENT_MEMORY_DIR`/`--dir <path>`/`--dir=<path>` directly (ignoring empty/whitespace values), loopback-only `Host` check, clamped `limit`/`offset`, validated `POST /api/approvals/:id/decision`, guarded SSE writes, fixed `getStats()` latest-outcome counting, bumped fallback version to `1.2.0`.
- **`dashboard/frontend/src/`:** Bumped `CONSOLE_VERSION` to `1.2.0`, updated `workspaceNameFromMemoryDir()` for `.comemor` and `.agent-memory`, fixed `OverviewScreen` typo (`record_failure_success` → `record_failure`), updated `.comemor` paths in `BenchmarkScreen.tsx` and `types.ts`.
- **Scripts & repo hygiene:** Updated `.gitignore` and `scripts/check-spdx.mjs` (both `.comemor` and `.agent-memory`), benchmark scripts (`harness.ts`, `benchmark-retrieval.ts`, `scale-benchmark.ts`), and `package.json` / `package-lock.json` across root, bridge, and frontend (`1.2.0`).
- **Tests:** Added `tests/unit/memoryDir.test.ts` (8 tests), `tests/security/audit-hardening.test.ts` (26 tests), `workspaceNameFromMemoryDir` test in `tests/unit/dashboardFormat.test.ts`; updated `tests/integration/startup-validation.test.ts`, `tests/security/command-policy.test.ts`, and `tests/security/dashboard-isolation.test.ts` (`res` null guard).
- **Documentation & Skill:** Added `skills/comemor/` (5 files), updated `README.md`, `CHANGELOG.md`, `AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/threat-model.md`, `docs/limitations.md`, `docs/operations/migration-guide.md`, `docs/operations/operations-guide.md`, `docs/release-checklist.md` (updated `.comemor/` paths and date), `docs/sbom-and-dependency-audit.md` (corrected `npm audit --omit=dev` status and `.comemor/` paths), `docs/architecture/*`, `docs/dashboard-*`, `docs/mcp-host-config.md`, `docs/user-guide.md`, and `docs/images/architecture-*.svg`. Left `web/` untouched so it does not claim `v1.2.0` is live on npm before publication.

---

## 7. CoMemor Agent Skill

- **Skill name:** `comemor`
- **Directory:** `skills/comemor/`
- **Files created:**
  - `skills/comemor/SKILL.md` (94 lines, 6,634 bytes)
  - `skills/comemor/references/setup.md` (140 lines, 6,236 bytes)
  - `skills/comemor/references/tool-reference.md` (128 lines, 8,175 bytes)
  - `skills/comemor/references/workflows.md` (67 lines, 5,852 bytes)
  - `skills/comemor/references/security.md` (40 lines, 4,077 bytes)
- **Validation:** `python C:\Users\prasa\.agents\skills\skill-creator\scripts\quick_validate.py skills/comemor` → `Skill is valid!`. All 4 relative reference links verified present.
- **Discovery convention:** Standard `skills/<name>/SKILL.md` directory with `agentskills.io` YAML frontmatter (`name`, `description`, `license`, `compatibility`, `metadata`).
- **Deliberate npm packaging choice:** Excluded `skills/` from `package.json` `"files"` so the runtime npm tarball stays lean; `skills.sh` discovers skills directly from the GitHub repository.
- **Install command (once pushed to `origin/main`):** `npx skills add CoMemor/CoMemor --skill comemor`
- **Indexing status:** **Not independently verified** — `skills/comemor/` has not been pushed to GitHub yet.

---

## 8. Release Preparation

- **Previous version / tag:** `1.1.5` (`v1.1.5`)
- **Prepared version:** `1.2.0` (minor bump: new `.comemor/` default with backward-compatible auto-migration, `skills/comemor/`, `feat:` bun/deno lockfile support `#32`, plus bug and security fixes — no breaking schema change)
- **Synchronized version files:** `package.json`, `package-lock.json`, `dashboard/bridge/package.json`, `dashboard/bridge/package-lock.json`, `dashboard/frontend/package.json`, `dashboard/frontend/package-lock.json`, `src/cli/args.ts`, `dashboard/bridge/src/index.ts`, `dashboard/frontend/src/App.tsx`, active `docs/`
- **Changelog:** `CHANGELOG.md` updated with `## [1.2.0] - 2026-12-24` (retained historical `## [Unreleased] — v1.1 Remediation (Phases 1–4 Baseline)` section to preserve `doc-consistency.test.ts` coverage)
- **GitHub release notes draft:** `reports/release-readiness/GITHUB-RELEASE-NOTES-v1.2.0.md`
- **Package contents verified:** 135 files, 1.1 MB packed / 4.0 MB unpacked; minor note: `dashboard/bridge/dist/` ships both `bundle.cjs` and individual compiled `.js`/`.d.ts`/`.map` files (~80 KB extra, unchanged from `1.1.5`).
- **Remaining publication steps (do NOT run until approved):**
  1. Merge `chore/release-audit-prep` into `main` (and verify GitHub Actions CI passes across Ubuntu, Windows, macOS × Node 22/24, plus `spdx-check`, `license-check`, and `cla`).
  2. Create signed/annotated tag `v1.2.0` using `reports/release-readiness/GITHUB-RELEASE-NOTES-v1.2.0.md`.
  3. Publish `npm publish` from clean CI/maintainer checkout after CI is green.
  4. Create GitHub Release `v1.2.0` from `reports/release-readiness/GITHUB-RELEASE-NOTES-v1.2.0.md`.
  5. Update `web/` marketing/docs pages from `1.1.5` to `1.2.0` **after** npm publication is live, and verify `npx skills add CoMemor/CoMemor --skill comemor` / `skills.sh` indexing.

---

## 9. Remaining Blockers

No code-level, license, or production-dependency blockers remain. The repository is ready to commit/push for CI and release execution:

1. **Cross-platform CI gate:** GitHub Actions matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `22.x`/`24.x`), `spdx-check.yml`, and `license-check.yml` must run and pass on the pushed branch before tagging/publishing.
2. **Pre-release `main` synchronization:** Local `main` is still at `48d0e68` while `chore/release-audit-prep` is based on `origin/main` (`d0d121c`).

Note: `@AzoicEmbassy` is confirmed via CLA signature commit `a022d5b` (joining `@Sketchh111`, `@RavaniRoshan`, and `@Sreevalli20`).

---

## 10. Owner Decisions (Resolved & Deferred)

- **Resolved in this pass:**
  - Updated transitive `hono` (`4.13.17` → `4.13.28`) and `dashboard/bridge` `semver` (`7.8.5` → `7.8.6`) — **0 production vulnerabilities** across all three packages.
  - Verified `scripts/check-licenses.mjs` (**PASS** across 236 production package entries) and `quick_validate.py skills/comemor` (**PASS**).
  - Confirmed `@AzoicEmbassy` from CLA commit `a022d5b`.
  - Kept `ENV_SECRET_ASSIGNMENT_REGEX` `\'` handling unchanged (preserves `DB_PASSWORD='foo\'bar'` regression test) and kept `package.json` `"files"` unchanged for `v1.2.0` stability.
- **Deferred (non-blocking post-release follow-ups):**
  1. Schedule a separate PR to upgrade dev-only `vitest@3.2.7` → `5.x` (clears remaining 8 dev-only advisories).
  2. Optional future tarball trim: ship only `dashboard/bridge/dist/bundle.cjs` instead of all files in `dashboard/bridge/dist/` (~80 KB savings).
- **Pending owner publication trigger:**
  3. Approve pushing `chore/release-audit-prep` to GitHub, running CI, merging to `main`, tagging `v1.2.0`, publishing to npm, creating the GitHub Release, and then updating `web/` (`1.1.5`/`.agent-memory/` → `1.2.0`/`.comemor/`) and verifying `skills.sh` indexing.
