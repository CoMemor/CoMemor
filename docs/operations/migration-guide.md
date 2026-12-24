# Migration Guide

> **Applies to:** CoMemor `v1.2.0`  
> **Target Record Schema Version:** `1`  
> **MCP Protocol Baseline:** `2024-11-05` / SDK `1.x` (`@modelcontextprotocol/sdk@1.32.2`)

---

## 1. Upgrading to v1.2.0 (from v1.0.x or v1.1.x)

No breaking record-schema change is required (`schemaVersion: 1`).

### Automatic `.agent-memory/` → `.comemor/` Directory Migration

Starting in `v1.2.0`, CoMemor uses `.comemor/` as its default workspace memory directory. When you run `npx comemor` in a repository without explicitly setting `--dir` or `AGENT_MEMORY_DIR`:

- **Only `.agent-memory/` exists:** CoMemor automatically renames `.agent-memory/` to `.comemor/` so all existing records, verification events, logs, and approval histories are preserved in place.
- **Rename fails (e.g., locked files on Windows or read-only permissions) or legacy path is a symlink:** CoMemor does **not** create an empty `.comemor/` folder. It prints a warning to `stderr` and continues using `.agent-memory/`. Close any running CoMemor/dashboard processes and restart (or rename manually) to finish migration.
- **Both `.comemor/` and `.agent-memory/` already exist:** CoMemor uses `.comemor/` and leaves `.agent-memory/` untouched without overwriting or merging either directory.
- **Explicit `--dir` / `AGENT_MEMORY_DIR`:** Respected verbatim and never renamed.
- **Standalone dashboard bridge (`npx comemor-dashboard`):** Reads `.comemor/` first and falls back read-only to `.agent-memory/` without renaming.

### Notable Behavioral Updates

1. **Unified CLI & Auto-Launched Dashboard:** Running `npx comemor` starts both the MCP stdio server and the bundled Memory Console (`http://127.0.0.1:4321`) automatically. Pass `--no-dashboard` (or set `COMEMOR_NO_DASHBOARD=1`) if running in headless CI.
2. **Verification Event Store (`verification-events.jsonl`):** Verification outcomes and Wilson lower-bound confidence are computed exclusively from deduplicated events (keyed by `attemptId`) recorded via `record_verification_outcome`.
3. **Environment Snapshots:** Package manager inference derives from command binary, `package.json` `packageManager`, or lockfiles (including `bun.lock`, `bun.lockb`, and `deno.lock`), falling back to `'unknown'` rather than assuming `'npm'`.
4. **Non-Executing `verify_fix` Contract:** CoMemor never executes remediation commands in-process (`executedByServer: false`); operator decisions in `approvals-resolved.jsonl` are audit records only, and the latest matching decision wins.

Update `.gitignore` in target repositories to ignore runtime artifacts under `.comemor/` (and keep `.agent-memory/` ignored if any developer has not yet migrated):

```gitignore
.comemor/index.db*
.comemor/logs.jsonl
.comemor/approvals-pending.jsonl
.comemor/approvals-resolved.jsonl
.comemor/dashboard.json
.comemor/.dashboard-launch.lockfile
```

---

## 2. Rebuilding the Disposable SQLite Index

`.comemor/index.db` is strictly a derived full-text search cache (FTS5). Your canonical history lives in `.comemor/records.jsonl` and `.comemor/verification-events.jsonl`.

To rebuild from scratch:

```bash
# 1. Ensure CoMemor and dashboard processes are stopped
rm .comemor/index.db*
# On Windows PowerShell:
Remove-Item .comemor/index.db* -Force

# 2. Restart CoMemor (re-creates tables and re-indexes JSONL automatically)
npx comemor
```

---

## 3. Host Configuration Updates

Update older manual `node .../dist/server.js` IDE configurations to `npx comemor` where practical (see [MCP Host Configuration](../mcp-host-config.md)):

```json
{
  "mcpServers": {
    "comemor": {
      "command": "npx",
      "args": ["comemor"],
      "cwd": "${workspaceFolder}"
    }
  }
}
```

Ensure Node.js **`>= 22.5.0`** is active in the environment used by your MCP host (required for built-in `node:sqlite`).

---

## 4. Normalizer Version Upgrades

Normalizer rules are versioned (`CURRENT_NORMALIZER_VERSION = 1`).

- The `records` SQLite table stores `normalizer_version` per entry.
- Fingerprints use `sha256:<hex>` computed over UTF-8 `normalizedOutput` (`src/core/fingerprint.ts`).
- Future normalizer bumps preserve existing v1 records while re-indexing cleanly.
