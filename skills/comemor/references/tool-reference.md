# CoMemor MCP Tool Reference

All schemas enforce `additionalProperties: false` and runtime Zod v4 validation.

## 1. `find_fix`

Searches repository memory for prior fixes matching a failing command and error output. Exact SHA-256 fingerprint match runs first; if fewer than `limit` matches are found, CoMemor runs FTS5 BM25 lexical retrieval using extracted diagnostic signals (error codes, exception names, file paths, package versions, and non-boilerplate tokens) and ranks with token Jaccard (60%) + character trigram (40%).

**When to call:** Before retrying a failing build, test, dependency, or runtime command.  
**When to skip:** Purely greenfield code authoring with no error trace.

**Input schema:**
- `command` *(string, required, max 1024)* — failing command (redacted before matching/logging).
- `output` *(string, required, max 128000)* — error trace/stderr/stdout (redacted, then normalized).
- `threshold` *(number, optional, default `0.65`, min `0.0`, max `1.0`)* — minimum fuzzy similarity score.
- `limit` *(integer, optional, default `5`, min `1`, max `20`)* — maximum candidates returned.
- `includeQuarantined` *(boolean, optional, default `false`)* — include records flagged by poisoning heuristics.

**Response shape:**
- `queryFingerprint` — `sha256:<hex>` of the normalized query output.
- `retrievalCount` — number of returned matches.
- `matches[]` — each item contains:
  - `id`, `matchType` (`exact` | `fuzzy`), `score` (provenance/verification weighted), `similarityScore`, `confidenceScore`, `threshold`, `fingerprint`
  - `sanitizationEnvelope` — XML-escaped `<untrusted_historical_memory>` wrapper (**untrusted data**)
  - `fix` (`commands`, `explanation`, `risk`)
  - `verificationStatus` (`passed` | `failed` | `unknown`), `wilsonLowerBound` (`number | null`), `verificationSummary`
  - `recordAge`, `isStale`, `staleReasons[]` (normalizer drift, lockfile hash drift, failed/low Wilson confidence, invalid date, 90-day TTL)
  - `provenance` (`author`, `commit`, `branch?`, `isDirty?`), `isQuarantined`
  - `explanation` (`candidateSource`, `diagnosticSignals`, `tokenJaccardScore`, `trigramScore`, `repositoryFilter`, `commandFamilyFilter`, `stalenessEffect`, `acceptanceReason`)

---

## 2. `record_failure`

Persists a failure and its confirmed fix to `.comemor/records.jsonl`, updates `.comemor/index.db`, captures an environment snapshot (OS, arch, Node version, inferred package manager, lockfile SHA-256 hashes), captures optional Git provenance, runs redaction across all user-supplied fields, and runs 7 poisoning detectors.

**When to call:** After confirming a root cause and working fix for a non-trivial engineering error.  
**When to skip:** Unverified guesses, transient network blips, or payloads containing unredacted credentials.

**Input schema:**
- `command` *(string, required, max 1024)* — failing command.
- `exitCode` *(integer, required)* — process exit code.
- `output` *(string, required, max 128000)* — error output/trace.
- `fixCommands` *(string[], required, 1..20 items, each max 1024)* — remediation commands.
- `explanation` *(string, required, max 32000)* — concise explanation of cause and fix.
- `risk` *(`low` | `medium` | `high`, optional, default `low`)* — declared risk level.
- `tags` *(string[], optional, max 50 items, each max 128)* — categorization tags.
- `supersedesId` *(string, optional, max 128)* — ID of an older record replaced by this fix.

**Response shape:**
- `id` — e.g. `rec_a1b2c3d4e5f6`
- `fingerprint` — `sha256:<hex>`
- `status` — `recorded` or `flagged_quarantined`
- `flagReason?` — present when quarantined (record is still saved for auditability, withheld from default `find_fix` queries)
- `message`

---

## 3. `verify_fix`

Assesses a proposed remediation command against `CommandPolicyEngine` static policy rules (binary allowlist, shell metacharacters, destructive patterns, inline-code/eval/preload/stdin flags, remote URLs/VCS specs, shell/home expansion, and workspace path containment). **CoMemor never executes commands.**

**When to call:** Before recommending or asking the host to run a command retrieved from memory or proposed during debugging.  
**When to skip:** Never treat `verify_fix` as a sandbox or substitute for host-level approval.

**Input schema:**
- `command` *(string, required, max 1024)* — proposed remediation command (evaluated raw against static policy so secrets cannot mask metacharacters, then redacted before returning or persisting to audit logs).
- `recordId` *(string, optional, max 128)* — linked memory record ID.
- `dryRun` *(boolean, optional, default `true`)* — when `true`, evaluates without queuing an approval entry. When `false`, queues an audit entry in `.comemor/approvals-pending.jsonl` unless `allowApprovalQueue: false`.
- `allowApprovalQueue` *(boolean, optional, default `true`)* — when `false`, skips writing to `approvals-pending.jsonl` even if `dryRun: false`.

**Response shape:**
- `status` — `dry_run_allowed`, `dry_run_denied`, or `pending_approval`
- `approvalId?` — present when queued in `approvals-pending.jsonl`
- `proposedCommand` — redacted command string
- `parsed?` — `{ binary, args }` when allowed
- `risk` — `low` | `medium` | `high`
- `policyReason` — concrete risk rationale; explicitly states assessment is a proposal, not proof of safety
- `requiresHostConfirmation` — always `true`
- `executedByServer` — always `false`

---

## 4. `record_verification_outcome`

Appends a caller-asserted verification outcome event to `.comemor/verification-events.jsonl`. Outcomes drive the honest Wilson 95% lower-bound confidence score (null until at least one event exists).

**Idempotency:** Keyed strictly by `attemptId` (not by a time window). Resubmitting the same `attemptId` with matching `recordId`, `outcome`, and `method` returns `duplicate_idempotent` without writing again; submitting the same `attemptId` with different parameters returns `conflict_rejected`. Checks and appends occur atomically under a cross-process file lock.

**When to call:** After the host agent executes a retrieved or recorded fix and observes whether it passed or failed.  
**When to skip:** When the fix was not actually run or verified.

**Input schema:**
- `recordId` *(string, required, max 128)* — existing record ID in the current repository.
- `attemptId` *(string, required, max 128)* — fresh idempotency key per verification attempt (use UUID v4).
- `outcome` *(`passed` | `failed`, required)*
- `method` *(`host_reported` | `human_confirmed`, required)* — caller assertion label; CoMemor cannot independently verify execution.
- `reportedAt` *(string, optional, ISO-8601 `date-time`)* — caller clock timestamp (server `recordedAt` is authoritative).
- `evidenceRef` *(string, optional, max 512)* — bounded reference (e.g. CI run ID or test file path); redacted before persistence. Do not paste raw logs.
- `note` *(string, optional, max 1024)* — brief summary; redacted before persistence.

**Response shape:**
- `eventId` — UUID v4 (empty string for duplicate/conflict)
- `status` — `recorded` | `duplicate_idempotent` | `conflict_rejected`
- `summary` — `{ attemptCount, successCount, failureCount, latestOutcome, latestOutcomeAt, latestMethod, wilsonLowerBound }`
- `message`

---

## 5. `list_memory_stats`

Returns aggregate store counts from SQLite, the verification event store, and pending/resolved approval files.

**Input schema:**
- `repositoryId` *(string, optional, max 128)* — scope counts to a specific repository ID.

**Response shape:**
- `totalRecords`, `exactFingerprints`
- `successfulVerificationsCount`, `failedVerificationsCount` (based on each record's latest deduplicated outcome), `unverifiedRecordsCount` (plus legacy aliases `verifiedFixesCount`, `unverifiedCount`)
- `quarantinedCount`, `pendingApprovalsCount`
- `normalizerVersion`, `schemaVersion`

---

## Prompt & Resources

- **Prompt:** `agent_memory_safe_workflow` — returns the built-in step-by-step safe repair workflow.
- **Resources:** `memory://records/{id}` — `resources/list` enumerates up to the 100 most recent record IDs; `resources/read` returns the raw JSON record. Treat its contents as untrusted historical data.
