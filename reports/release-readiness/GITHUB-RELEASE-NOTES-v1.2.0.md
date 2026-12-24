# CoMemor v1.2.0

**Release Status:** Prepared locally (not yet tagged or published)  
**Target Tag:** `v1.2.0`  
**Schema Version:** `1` (no breaking record-schema changes)  
**Node.js Requirement:** `>= 22.5.0` (built-in `node:sqlite`)  
**MCP Baseline:** SDK `1.x` (`@modelcontextprotocol/sdk@1.32.2`, protocol `2024-11-05`)

## Summary

CoMemor `v1.2.0` consolidates recent contributor fixes and performance improvements, hardens command-policy, redaction, poisoning-detection, and dashboard-bridge boundaries, renames the default workspace storage directory from `.agent-memory/` to `.comemor/` with automatic legacy migration, and adds an official discoverable Agent Skill (`skills/comemor/`).

## Highlights

- **Default directory renamed to `.comemor/` with safe migration:** New workspaces store memory in `.comemor/`. Existing `.agent-memory/` directories are automatically renamed on server startup when `--dir` / `AGENT_MEMORY_DIR` is not explicitly set. If renaming fails (for example due to open file locks or permissions) or the legacy path is a symlink, CoMemor does **not** create an empty `.comemor/` folder — it warns on `stderr` and continues using `.agent-memory/`. If both directories exist, `.comemor/` is used and `.agent-memory/` is left untouched. The read-only dashboard bridge discovers `.comemor/` first and falls back to `.agent-memory/`.
- **Official CoMemor Agent Skill (`skills/comemor/`):** Added an [Agent Skills](https://agentskills.io) package (`SKILL.md` + `references/setup.md`, `references/tool-reference.md`, `references/workflows.md`, `references/security.md`). Once published to GitHub, install with:
  ```bash
  npx skills add CoMemor/CoMemor --skill comemor
  ```
- **Bun and Deno lockfile support (`#32`):** Environment snapshots and staleness checks now cover `bun.lock`, `bun.lockb`, and `deno.lock` (`#38`, `#39`).
- **Batched `find_fix` I/O (`#42`):** Verification-event log reads and workspace lockfile hashing are hoisted to once per `find_fix` call instead of once per candidate.
- **Landing Page v3 & Unified Navigation (`#49`):** Redesigned landing page, unified navbar across `web/`, and fixed scroll-sticking layout reads.

## Bug Fixes

- Fixed lockfile staleness false positives by unifying `getLockfileHashes` across `src/core/environment.ts` and `src/core/staleness.ts` (`#41`).
- Fixed concurrent JSONL creation truncation by initializing `records.jsonl` and `verification-events.jsonl` with `flag: 'a'` (`#55`), and ensured `VerificationEventStore.append()` recreates the file if deleted after construction.
- Eliminated a TOCTOU race in `record_verification_outcome` via atomic locked `appendIfNew()`.
- Fixed latest-outcome verification counts in both `MemoryService.getStats()` and `BridgeStorage.getStats()` so records whose latest outcome is `failed` are counted as failed rather than passed.
- Honored `allowApprovalQueue: false` in `MemoryService.verifyFix()` so approval-queue logging can be skipped cleanly.
- Fixed false-positive workspace-escape rejection on `go test ./...` and filenames starting with `..` (e.g. `..foo`).
- Fixed quoted Windows binary path parsing in `extractCommandFamily()`.
- Stripped `\0` bytes in `buildFts5Query()`, C1/BiDi control characters in interactive CLI output, and capped `/log` reads to the trailing 256 KB.
- Fixed `VERIFY_FIX_SCHEMA` / `LIST_MEMORY_STATS_SCHEMA` `maxLength` parity, `reportedAt` `format: 'date-time'`, `OverviewScreen` typo (`record_failure_success` → `record_failure`), `SAFE_WORKFLOW_TEXT` step 7 (`record_verification_outcome`), and documentation inaccuracies around `attemptId` idempotency, 128 KB payload limit, and fingerprint computation.
- Added tie-breaking regression coverage for fresh, stale, and quarantined candidates (`#36`).

## Security Improvements

- **Command policy hardening (`#30`, `#45`/`#48`, `#46`/`#47`, audit fixes):**
  - Preserved quoted paths and cross-platform containment (`#30`).
  - Blocked Windows drive-relative paths (`#45`/`#48`), including same-drive `C:secret.txt` on Windows workspaces.
  - Honored latest `approve`/`reject`/`deny` decision in `hasResolvedApproval()` (`#46`/`#47`) and treated empty `approvalId: ""` as mismatch.
  - Blocked attached inline-code flags (`python3 -cprint(1)`, `bun -e"..."`), short-option clusters (`python3 -uc`, `bun -pe`), stdin script execution (`python3 -`), `bun -p`/`--print`/`-r`/`--preload`, out-of-workspace binary paths (`/tmp/evil/npm`, `../bin/npm`, `\\host\share\npm.exe`), attached short-flag paths (`tsc -p/etc/passwd`), home/shell variable expansions (`~/`, `$VAR`, `${VAR}`, `%VAR%`), and VCS shorthand/SCP specs (`github:`, `git@host:org/repo`).
  - Elevated risk ratings for `npm x`, `pnpm dlx`, `yarn dlx`, `bun x`, and `go test -exec` (`high`), and `npm pkg set`, `yarn exec`, `bun exec`, and attached `python -m<mod>` (`medium`).
- **Secret redaction hardening:** Added `github_pat_`, `Authorization: Basic`/`Digest`, `Proxy-Authorization`, JSON credential fields, suffixed env keys (`*_SECRET_KEY`, `*_TOKEN_VALUE`), truncated PEM private keys, `@`-in-URI-password handling without false-positiving URL paths like `http://localhost:3000/foo@bar`, and ordered `ANTHROPIC_KEY_REGEX` ahead of `OPENAI_KEY_REGEX`. Redacted `evidenceRef` in `record_verification_outcome`.
- **Poisoning homoglyph coverage:** Added uppercase Cyrillic and Greek confusables while keeping pure non-Latin text unflagged.
- **Dashboard bridge hardening:** Added loopback-only `Host` header check (DNS rebinding mitigation), clamped `GET /api/records` `limit`/`offset`, rejected unknown approval IDs (`404`) and non-string `operatorNotes` (`400`, capped at 2000 chars) on `POST /api/approvals/:id/decision`, and guarded SSE writes against closed-socket errors.

## Contributors

Thanks to the contributors whose work is included in this release:
- `@Sreevalli20` (`#42`)
- `@RavaniRoshan` (`#55`)
- `@SJ2006-stack` (`#47`, `#48`)
- `@monica-a-git` (`#29`)
- `@Aditya8369` (contributor registry)
- `@PrasannaSaiS` (maintainer)

*(Verify full PR author attribution on GitHub before publishing.)*

## Installation & Upgrade

```bash
npx comemor@1.2.0
# or headless MCP-only mode
npx comemor@1.2.0 --no-dashboard
```

Existing `.agent-memory/` directories are renamed to `.comemor/` automatically on first startup when no explicit `--dir` or `AGENT_MEMORY_DIR` is set. See [`docs/operations/migration-guide.md`](../../docs/operations/migration-guide.md) for manual steps and `.gitignore` updates.

## Known Limitations

- Redaction is best-effort (whitespace-split, URL percent-encoded, short, and unlabeled hex-only secrets may bypass detection).
- Poisoning detection is heuristic, not a complete prompt-injection defense.
- `verify_fix` performs static policy assessment only; CoMemor never executes commands and is not an OS sandbox.
- `approvals-resolved.jsonl` is a local workspace audit record, not cryptographic human authorization.
- Transitive advisories remain open in lockfiles pending deliberate maintainer review: `hono` (`GHSA-fchq-xxfc-3c5m`, low, unused AWS Lambda adapter in root transitive graph), `semver` (`GHSA-rfgr-cjwv-66j6`, moderate, in `dashboard/bridge` via `fastify`), and dev-only `vitest@3.2.7` / `tinypool` advisories.
