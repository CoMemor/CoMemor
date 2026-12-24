# CoMemor Setup & Configuration Reference

## Prerequisites

- **Node.js `>= 22.5.0`** (required for built-in `node:sqlite` `DatabaseSync`; no native addon compilation needed).
- **npm** (or `npx`) to run `comemor`.
- **Git** (optional) for commit, branch, and dirty-tree provenance recording.

## Running CoMemor

```bash
# Start MCP stdio server + auto-launch local Memory Console on http://127.0.0.1:4321
npx comemor

# Run MCP stdio server only (recommended for headless CI or minimal setups)
npx comemor --no-dashboard

# Run only the standalone Memory Console bridge
npx comemor-dashboard
```

When launched by a non-interactive MCP host (non-TTY), the interactive slash-command REPL and decorative banner are suppressed automatically. `stdout` carries MCP JSON-RPC framing only; all diagnostics go to `stderr` and `.comemor/logs.jsonl`.

## MCP Host Configuration Examples

### Claude Code
```bash
claude mcp add comemor -- npx comemor
```

### Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "comemor": {
      "command": "npx",
      "args": ["comemor"],
      "cwd": "."
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "comemor": {
      "command": "npx",
      "args": ["comemor"],
      "cwd": "/absolute/path/to/your/project"
    }
  }
}
```

### VS Code (`.vscode/mcp.json`)
```json
{
  "servers": {
    "comemor": {
      "type": "stdio",
      "command": "npx",
      "args": ["comemor"]
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`) & Google Antigravity (`~/.gemini/antigravity/mcp.json`)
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

## CLI Flags and Environment Variables

| Flag | Environment Variable | Default | Purpose |
|---|---|---|---|
| `--no-dashboard` | `COMEMOR_NO_DASHBOARD=1` | off | Run MCP stdio server only without launching the local dashboard |
| `-p, --port <port>`, `--dashboard-port <port>` | `COMEMOR_DASHBOARD_PORT` (or `BRIDGE_PORT`) | `4321` | Preferred dashboard port on `127.0.0.1` (falls back if occupied) |
| `--dir <path>` | `AGENT_MEMORY_DIR` | `./.comemor` (auto-migrates `./.agent-memory`) | Explicit memory storage directory |
| `--repo <name>` | `AGENT_MEMORY_REPO` | basename of `cwd` | Repository identifier used for scoping and stats |
| `-v, --verbose` | `COMEMOR_VERBOSE=1` | off | Emit verbose logs (and SQLite experimental notice) to `stderr` |
| `-V, --version` | — | — | Print version to `stderr` and exit |
| `-h, --help` | — | — | Print help text to `stderr` and exit |
| — | `LOG_LEVEL` | `info` | Pino log level for `.comemor/logs.jsonl` |
| — | `NO_COLOR=1` | auto | Disable ANSI terminal colors |
| — | `COMEMOR_ASCII=1` | auto | Use ASCII fallback characters instead of Unicode banner glyphs |
| — | `COMEMOR_SHOW_SQLITE_WARNING=1` | off | Keep Node's SQLite `ExperimentalWarning` visible on `stderr` |

## Storage Layout & Legacy Migration

By default, CoMemor stores workspace memory under `.comemor/`:

```text
.comemor/
├── records.jsonl               # Append-only canonical failure-fix store (review before committing)
├── verification-events.jsonl   # Append-only outcome events behind Wilson scores
├── index.db                    # Disposable SQLite FTS5 index (gitignored, auto-rebuilt)
├── logs.jsonl                  # Structured server logs (gitignored)
├── approvals-pending.jsonl     # Audit entries queued by verify_fix(dryRun: false) (gitignored)
├── approvals-resolved.jsonl    # Human decision audit log (gitignored)
└── dashboard.json              # Local dashboard URL/PID coordination (gitignored)
```

Upgrading from `< 1.2.0`:
- If `.agent-memory/` exists and `.comemor/` does not (and neither `--dir` nor `AGENT_MEMORY_DIR` is explicitly set), CoMemor renames `.agent-memory/` to `.comemor/` automatically on startup.
- If renaming fails (for example due to an open file lock on Windows or read-only permissions), CoMemor does **not** create an empty `.comemor/` folder; it warns on `stderr` and continues using `.agent-memory/` so existing history is preserved.
- If both `.comemor/` and `.agent-memory/` already exist, CoMemor uses `.comemor/` and leaves `.agent-memory/` untouched without overwriting or merging either directory.
- Recommended `.gitignore` entries: ignore `.comemor/*.db*`, `.comemor/logs.jsonl`, `.comemor/approvals-pending.jsonl`, `.comemor/approvals-resolved.jsonl`, `.comemor/dashboard.json`, and `.comemor/.dashboard-launch.lockfile` (plus legacy `.agent-memory/` equivalents if still present).

## Verification & Interactive Commands

In an interactive terminal running `npx comemor`, use:
- `/help` — list slash commands
- `/status` — verify MCP server, workspace, and dashboard health
- `/stats` — show record, verification, quarantine, and pending-approval counts
- `/records [n]` — inspect recent records (default 10, max 50)
- `/log [n]` — inspect recent log entries (default 15, max 100)
- `/dashboard` — show dashboard URL and reachability
- `/version`, `/clear`, `/quit`

## Common Setup Issues

1. **`unsupported_node_version`:** Upgrade Node.js to `>= 22.5.0` and make sure your MCP host's `PATH` resolves that version.
2. **`startup_validation_failed` on `AGENT_MEMORY_DIR` or `AGENT_MEMORY_REPO`:** Ensure neither variable is blank whitespace, `AGENT_MEMORY_DIR` is not an existing regular file, and its parent directory exists.
3. **JSON-RPC parse errors in MCP host:** Confirm no wrapper script or shell profile prints text to `stdout`. Run `npx comemor --no-dashboard` to test pure stdio.
4. **Dashboard unavailable / port busy:** CoMemor automatically probes fallback ports on `127.0.0.1` when `4321` is occupied, and dashboard failures never stop the MCP server. Run with `--verbose` to inspect stderr diagnostics.
5. **Corrupt or missing SQLite index:** Stop CoMemor and dashboard processes, delete `.comemor/index.db*`, and restart; CoMemor rebuilds the index automatically from `.comemor/records.jsonl`.
