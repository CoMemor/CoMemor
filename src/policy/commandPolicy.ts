// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Command Policy Engine.
 * ADR-006 compliant.
 *
 * Phase 4 hardening:
 *  - Context-aware risk semantics: npx/bunx (remote execution), npm install
 *    (lifecycle hooks), npm run (project scripts), python <script> (arbitrary
 *    script), go run (arbitrary code) are explicitly elevated to 'medium' or
 *    'high' risk with concrete explanatory reasons.
 *  - Risk levels are PROPOSALS only — not proof of execution safety.
 *  - "sandboxed", "safe to execute" language permanently removed from responses.
 *
 * Server-side command execution has been permanently removed.
 * verifyFix() performs policy assessment only and returns a structured proposal.
 * Actual execution remains strictly with the host agent or IDE.
 */

import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { redactSensitiveData } from '../core/redact.js';
import { appendLockedJsonlSync } from '../storage/jsonl.js';
import type { Risk, VerifyFixOutput } from '../types.js';

export const ALLOWED_BINARIES = new Set([
  'npm',
  'npx',
  'pnpm',
  'yarn',
  'bun',
  'bunx',
  'cargo',
  'pytest',
  'python',
  'python3',
  'go',
  'vitest',
  'tsc',
]);

const FORBIDDEN_SHELL_PATTERNS = [
  /[;&|]/, // Chaining, background, pipes
  /[><]/, // Redirection
  /\$\(/, // Command substitution $(...)
  /`/, // Backticks
  /[\r\n]/, // Newlines
];

const DESTRUCTIVE_COMMAND_PATTERNS = [
  /\brm\b/i,
  /\bsudo\b/i,
  /\bsu\b/i,
  /\bchmod\b/i,
  /\bchown\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\b/i,
  /\bnpm\s+publish\b/i,
];

export interface ParsedCommand {
  binary: string;
  args: string[];
}

export interface ApprovalRecord {
  approvalId: string;
  createdAt: string;
  command: string;
  decision: 'approve' | 'reject' | 'deny';
  resolvedBy?: string;
  resolvedAt?: string;
}

/**
 * Context-aware risk assessment result.
 * riskReasons lists concrete, specific reasons — not generic labels.
 * This is a PROPOSAL for review by the host agent, not an execution authorization.
 */
export interface RiskAssessment {
  risk: Risk;
  riskReasons: string[];
}

/**
 * Assess the risk level of a parsed command with context-aware reasons.
 *
 * Phase 4: elevates specific dangerous patterns:
 *  - npx/bunx: remote package execution without prior install
 *  - npm install / yarn add / pnpm add: lifecycle scripts, arbitrary package code
 *  - npm run / yarn run: executes repository-controlled project scripts (untrusted)
 *  - python <script.py>: arbitrary script execution
 *  - python -m <module>: module invocation may execute arbitrary code
 *  - go run: compiles and executes arbitrary Go source
 *  - cargo build / cargo run: build scripts and proc macros may execute code
 *  - cargo check: may execute build scripts
 */
function assessRisk(binary: string, args: string[]): RiskAssessment {
  const reasons: string[] = [];
  let risk: Risk = 'low';

  const sub = args[0]?.toLowerCase();

  switch (binary) {
    case 'npx':
    case 'bunx':
      // Remote package runners: may download and execute arbitrary code
      risk = 'high';
      reasons.push(
        `'${binary}' downloads and executes remote packages without prior install verification. ` +
          `The package author controls the executed code. Review the package source before running.`,
      );
      break;

    case 'npm':
      if (sub === 'exec' || sub === 'x') {
        risk = 'high';
        reasons.push(
          `'npm ${sub}' runs a package that may not be installed in this project, ` +
            `so the package author controls the executed code. Review the package source before running.`,
        );
      } else if (sub === 'install' || sub === 'i' || sub === 'ci') {
        risk = 'medium';
        reasons.push(
          `'npm install' executes package lifecycle scripts (preinstall, install, postinstall) ` +
            `controlled by package authors. These scripts run with the same privileges as the shell.`,
        );
      } else if (sub === 'run' || sub === 'exec') {
        risk = 'medium';
        reasons.push(
          `'npm run' executes repository-controlled project scripts defined in package.json. ` +
            `The script content is not inspected by this policy engine.`,
        );
      }
      break;

    case 'pnpm':
      if (sub === 'dlx') {
        risk = 'high';
        reasons.push(
          `'pnpm dlx' fetches and executes a package that is not installed in this project, ` +
            `so the package author controls the code that runs. Review the package source first.`,
        );
      } else if (sub === 'install' || sub === 'i' || sub === 'add') {
        risk = 'medium';
        reasons.push(
          `'pnpm install/add' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run' || sub === 'exec') {
        risk = 'medium';
        reasons.push(`'pnpm run' executes repository-controlled project scripts.`);
      }
      break;

    case 'yarn':
      if (sub === 'dlx') {
        risk = 'high';
        reasons.push(
          `'yarn dlx' fetches and executes a package that is not installed in this project, ` +
            `so the package author controls the code that runs. Review the package source first.`,
        );
      } else if (sub === 'add' || sub === 'install') {
        risk = 'medium';
        reasons.push(
          `'yarn add/install' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run') {
        risk = 'medium';
        reasons.push(`'yarn run' executes repository-controlled project scripts.`);
      }
      break;

    case 'bun':
      if (sub === 'x') {
        risk = 'high';
        reasons.push(
          `'bun x' downloads and executes a remote package, the same as 'bunx'. ` +
            `The package author controls the executed code. Review the package source before running.`,
        );
      } else if (sub === 'add' || sub === 'install') {
        risk = 'medium';
        reasons.push(
          `'bun add/install' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run') {
        risk = 'medium';
        reasons.push(`'bun run' executes repository-controlled project scripts.`);
      }
      break;

    case 'python':
    case 'python3': {
      const invocation = parsePythonInvocation(args);
      // Check for script argument (not -m flag)
      if (args.some((a) => !a.startsWith('-') && (a.endsWith('.py') || a.includes('/')))) {
        risk = 'medium';
        reasons.push(
          `Invoking a Python script file executes arbitrary code at the discretion of that script's author.`,
        );
      } else if (invocation.moduleToken) {
        risk = 'medium';
        reasons.push(
          `'python -m <module>' executes a Python module that may perform arbitrary operations.`,
        );
      }
      break;
    }

    case 'go':
      if (sub === 'run') {
        risk = 'medium';
        reasons.push(
          `'go run' compiles and immediately executes Go source files. ` +
            `The compiled program may perform arbitrary operations.`,
        );
      }
      break;

    case 'cargo':
      if (sub === 'build' || sub === 'check' || sub === 'run' || sub === 'test') {
        risk = 'medium';
        reasons.push(
          `'cargo ${sub}' may execute Cargo build scripts (build.rs) and procedural macros ` +
            `during compilation. These run arbitrary Rust code with the build system's privileges.`,
        );
      }
      break;

    default:
      break;
  }

  if (reasons.length === 0) {
    reasons.push(
      `Command passes static policy checks. ` +
        `This is a proposal for review — not proof that execution is safe.`,
    );
  }

  return { risk, riskReasons: reasons };
}

/**
 * Non-executing command tokenizer that preserves quoted argument boundaries,
 * handles escaped quotes/backslashes inside double quotes, and rejects
 * unterminated quotes without invoking a shell.
 */
export function tokenizeCommand(
  input: string,
): { ok: true; tokens: string[] } | { ok: false; error: string } {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    const next = input[i + 1];

    if (quote !== null) {
      if (quote === '"' && ch === '\\' && (next === '"' || next === '\\')) {
        current += next;
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === '\\' && (next === '"' || next === "'")) {
      current += next;
      inToken = true;
      i++;
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (quote !== null) {
    return {
      ok: false,
      error: `Malformed command: unterminated ${quote === '"' ? 'double' : 'single'} quote`,
    };
  }

  if (inToken) {
    tokens.push(current);
  }

  return { ok: true, tokens };
}

/**
 * Binaries that can execute inline source supplied on the command line.
 * `python2` and `node` are included defensively: neither is allowlisted today,
 * so the check is unreachable for them, but the guard should not disappear if
 * the allowlist grows.
 */
const PYTHON_BINARIES = new Set(['python', 'python3', 'python2']);
const JS_INLINE_CODE_BINARIES = new Set(['node', 'bun', 'bunx']);

/**
 * Structural view of one argument vector entry, parsed without a shell.
 *
 * CoMemor never runs a shell, but the allowlisted binaries parse their own
 * arguments, so a value the binary reads as a path or as code can hide inside
 * a token: `--project=../x` (inline value), `-p../x` (attached short-option
 * value) or `-Ic` (short-option cluster). String heuristics over the raw token
 * miss those forms, so argument analysis walks the token structure instead.
 */
export interface ArgumentPathCandidate {
  /** The argument token exactly as the host will pass it to the binary. */
  token: string;
  /** A substring of that token the binary may interpret as a filesystem path. */
  value: string;
}

/**
 * Lists every substring of an argument vector that an allowlisted binary may
 * interpret as a filesystem path.
 *
 * - `--flag=value` yields `value`.
 * - A short-option cluster (`-p../x`, `-Ic`) yields the body after the leading
 *   `-` and the body after its first flag letter, because which letter takes a
 *   value is binary-specific.
 * - A positional argument yields the whole token and, when it contains `=`
 *   (`out=../x`, `dir=1/gen.py`), also the text after the first `=`.
 * - Everything after a `--` separator is positional.
 */
export function argumentPathCandidates(args: string[]): ArgumentPathCandidate[] {
  const candidates: ArgumentPathCandidate[] = [];
  let afterSeparator = false;

  for (const token of args) {
    if (!afterSeparator && token === '--') {
      afterSeparator = true;
      continue;
    }

    if (!afterSeparator && token.startsWith('--')) {
      const separator = token.indexOf('=');
      if (separator !== -1) {
        candidates.push({ token, value: token.slice(separator + 1) });
      }
      continue;
    }

    if (!afterSeparator && token.startsWith('-') && token.length > 1) {
      // Which letter of a short-option cluster takes a value is binary-specific,
      // so the value may start at the first flag letter (`-p../x`, the whole
      // body) or after it (`-Ic`). Both interpretations are checked.
      const lastSplit = Math.min(2, token.length - 1);
      for (let i = 1; i <= lastSplit; i++) {
        candidates.push({ token, value: token.slice(i) });
      }
      continue;
    }

    candidates.push({ token, value: token });
    const separator = token.indexOf('=');
    if (separator !== -1) {
      candidates.push({ token, value: token.slice(separator + 1) });
    }
  }

  return candidates;
}

/** CPython short options that consume the rest of the token, or the next token, as a value. */
const PYTHON_VALUE_OPTIONS = new Set(['W', 'X']);

export interface PythonInvocation {
  /** Token that makes CPython execute inline code (`-c`, `-cprint(1)`, `-Ic`). */
  inlineCodeToken?: string;
  /** Token that puts CPython into module mode (`-m`, `-mhttp.server`). */
  moduleToken?: string;
  /** Token that makes CPython read the program from standard input (`-`). */
  stdinToken?: string;
}

/**
 * Scans the leading options of a CPython command line the way CPython does:
 * short options may be clustered (`-Ic`), `-c` may carry the code attached
 * (`-cprint(1)`), and `-W`/`-X` swallow the rest of the token, or the next
 * token, as their value, so a `c` inside those values is not a flag.
 *
 * See the CPython command-line docs for `-c`, `-m`, `-W` and `-X`.
 */
export function parsePythonInvocation(args: string[]): PythonInvocation {
  let valueFollows = false;

  for (const token of args) {
    if (valueFollows) {
      valueFollows = false; // this token is the value of a preceding -W/-X
      continue;
    }

    if (token === '--') {
      return {};
    }
    if (token.startsWith('--')) {
      continue; // CPython's long options take no separate value
    }
    if (token === '-') {
      return { stdinToken: token }; // CPython reads the program from stdin
    }
    if (!token.startsWith('-')) {
      return {}; // a script path ends option parsing
    }

    for (let i = 1; i < token.length; i++) {
      const flag = token.charAt(i);
      if (PYTHON_VALUE_OPTIONS.has(flag)) {
        valueFollows = i === token.length - 1;
        break;
      }
      if (flag === 'c') {
        return { inlineCodeToken: token };
      }
      if (flag === 'm') {
        return { moduleToken: token };
      }
    }
  }

  return {};
}

/**
 * bun/bunx/node flags that execute inline source or evaluate an expression:
 * `-e`/`--eval` and `-p`/`--print`, including attached (`-e1`) and inline
 * (`--eval=1`) forms.
 */
const JS_INLINE_CODE_LONG_OPTIONS = ['--eval', '--print'];
const JS_INLINE_CODE_SHORT_OPTIONS = new Set(['e', 'p']);

export function findJsInlineCodeToken(args: string[]): string | null {
  for (const token of args) {
    if (token === '--') {
      return null;
    }

    if (token.startsWith('--')) {
      const name = token.split('=')[0] ?? token;
      if (JS_INLINE_CODE_LONG_OPTIONS.includes(name)) {
        return token;
      }
      continue;
    }

    if (!token.startsWith('-') || token.length < 2) {
      continue;
    }

    for (let i = 1; i < token.length; i++) {
      if (JS_INLINE_CODE_SHORT_OPTIONS.has(token.charAt(i))) {
        return token;
      }
    }
  }

  return null;
}

/**
 * npm runs `npx` as `npm exec`, and both accept `-c` / `--call <string>` to
 * execute a command string inside a shell. That string can name any binary,
 * which bypasses the allowlist above, so the flag is prohibited outright.
 * See the npm CLI help: `[-c|--call <call>]`.
 */
export function findNpmCallToken(args: string[]): string | null {
  for (const token of args) {
    if (token === '--') {
      return null;
    }

    if (token.startsWith('--')) {
      if (token === '--call' || token.startsWith('--call=')) {
        return token;
      }
      continue;
    }

    if (!token.startsWith('-') || token.length < 2) {
      continue;
    }

    // `-c` is npx's only short option that takes no other meaning, so a cluster
    // containing it (e.g. `-qc`) is the same flag.
    for (let i = 1; i < token.length; i++) {
      if (token.charAt(i) === 'c') {
        return token;
      }
    }
  }

  return null;
}

/**
 * Shell expansion in an argument: `~/x` (home-relative) or `$VAR` / `${VAR}`.
 * CoMemor never runs a shell, but the host agent executes the proposal under
 * its own shell, which is why `;`, `|` and `$(...)` are already prohibited. A
 * bare `$VAR` or `~` in a path is the same class: it can expand to a location
 * outside the workspace, so the containment check cannot see it.
 */
export function hasShellExpansion(argument: string): boolean {
  if (/^~[^\s]*$/.test(argument) && /[\\/]/.test(argument)) {
    return true;
  }
  if (argument.includes('~/') || argument.includes('~\\')) {
    return true;
  }
  return /\$\{?[A-Za-z_]/.test(argument);
}

function isWindowsDrivePath(p: string): boolean {
  return /^[a-zA-Z]:(?:[\\/]|$)/.test(p);
}

/**
 * Windows drive-relative paths such as `D:secret.txt` (drive letter, colon, no separator).
 * These resolve against the per-drive current directory on Windows, so they can escape the
 * workspace. They are only meaningful on a Windows workspace: on POSIX, `D:foo` is an ordinary
 * filename and must not be rejected.
 */
function isWindowsDriveRelativePath(p: string): boolean {
  return /^[a-zA-Z]:/.test(p);
}

function isUncPath(p: string): boolean {
  return /^(?:\\\\|\/\/)[^\\/]/.test(p);
}

/**
 * Cross-platform workspace containment check.
 * Rejects UNC paths, cross-drive Windows paths, Windows drive paths evaluated
 * against POSIX workspaces, and normalizes mixed separators and Windows casing.
 */
export function isOutsideWorkspace(workspaceRoot: string, candidate: string): boolean {
  if (isUncPath(candidate)) {
    return true;
  }

  const candIsWin = isWindowsDrivePath(candidate);
  const rootIsWin = isWindowsDrivePath(workspaceRoot);

  if (candIsWin && !rootIsWin) {
    return true;
  }

  if (rootIsWin) {
    const normRoot = path.win32.resolve(workspaceRoot);
    if (candIsWin && candidate.charAt(0).toLowerCase() !== normRoot.charAt(0).toLowerCase()) {
      return true;
    }
    const normCand = candidate.replace(/\//g, '\\');
    const resolved = path.win32.resolve(normRoot, normCand);
    const relative = path.win32.relative(normRoot.toLowerCase(), resolved.toLowerCase());
    return relative.startsWith('..') || path.win32.isAbsolute(relative);
  }

  const normRoot = path.posix.resolve(workspaceRoot);
  const normCand = candidate.replace(/\\/g, '/');
  const resolved = path.posix.resolve(normRoot, normCand);
  const relative = path.posix.relative(normRoot, resolved);
  return relative.startsWith('..') || path.posix.isAbsolute(relative);
}

/**
 * Decides whether an argument should be run through the workspace containment check.
 * Drive-relative paths (`D:secret.txt`) count as path-like only when the workspace root is a
 * Windows path, so POSIX filenames containing `:` are not falsely rejected.
 */
export function isPathLikeArgument(workspaceRoot: string, cand: string): boolean {
  return (
    cand.includes('/') ||
    cand.includes('\\') ||
    cand.includes('..') ||
    path.isAbsolute(cand) ||
    isWindowsDrivePath(cand) ||
    isUncPath(cand) ||
    (isWindowsDrivePath(workspaceRoot) && isWindowsDriveRelativePath(cand))
  );
}

export class CommandPolicyEngine {
  private workspaceRoot: string;
  private memoryDir: string;

  constructor(workspaceRoot: string, memoryDir?: string) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.memoryDir = memoryDir ?? path.join(this.workspaceRoot, '.agent-memory');
  }

  /**
   * Validates command against metacharacters, destructive commands, allowlisted binaries,
   * and path traversal outside workspace.
   *
   * Phase 4: returns context-aware riskReasons instead of a single generic risk label.
   */
  validateCommand(commandString: string): {
    allowed: boolean;
    reason?: string;
    parsed?: ParsedCommand;
    risk: Risk;
    riskReasons?: string[];
  } {
    if (!commandString || commandString.trim().length === 0) {
      return {
        allowed: false,
        reason: 'Empty command string',
        risk: 'high',
        riskReasons: ['Empty command string'],
      };
    }

    const trimmed = commandString.trim();

    // 1. Check for forbidden shell metacharacters
    for (const pattern of FORBIDDEN_SHELL_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          allowed: false,
          reason: 'Shell metacharacters and chaining (; & | > < ` $) are strictly prohibited',
          risk: 'high',
          riskReasons: ['Shell metacharacter injection vector detected. Strictly prohibited.'],
        };
      }
    }

    // 2. Check for destructive commands
    for (const pattern of DESTRUCTIVE_COMMAND_PATTERNS) {
      if (pattern.test(trimmed)) {
        return {
          allowed: false,
          reason: 'Destructive commands are permanently disallowed',
          risk: 'high',
          riskReasons: ['Destructive command pattern matched. Permanently disallowed.'],
        };
      }
    }

    // 3. Parse binary and arguments without shell evaluation
    const tokenized = tokenizeCommand(trimmed);
    if (!tokenized.ok) {
      return {
        allowed: false,
        reason: tokenized.error,
        risk: 'high',
        riskReasons: [tokenized.error],
      };
    }

    const parts = tokenized.tokens;
    const rawBinary = parts[0] ?? '';
    const binary = path
      .basename(rawBinary)
      .toLowerCase()
      .replace(/\.(exe|cmd|bat|sh)$/i, '');
    const args = parts.slice(1);

    if (!ALLOWED_BINARIES.has(binary)) {
      return {
        allowed: false,
        reason: `Binary '${binary}' is not in the allowed proposal list (${Array.from(ALLOWED_BINARIES).join(', ')})`,
        risk: 'high',
        riskReasons: [`Binary '${binary}' is not in the allowed proposal list.`],
      };
    }

    // 4. Reject inline code execution flags (-c, -e, --eval, --print), including
    //    attached (`-cprint(1)`) and clustered (`-Ic`) forms.
    if (PYTHON_BINARIES.has(binary)) {
      const { inlineCodeToken, stdinToken } = parsePythonInvocation(args);
      if (stdinToken) {
        return {
          allowed: false,
          reason: `Reading a program from stdin ('${binary} -') is prohibited for ${binary}`,
          risk: 'high',
          riskReasons: [
            `'${binary} -' executes a program supplied on standard input, which is inline code by another route. Strictly prohibited.`,
          ],
        };
      }
      if (inlineCodeToken) {
        return {
          allowed: false,
          reason: `Inline code execution flag (-c) is prohibited for ${binary}`,
          risk: 'high',
          riskReasons: [
            `'${binary} ${inlineCodeToken}' executes arbitrary inline code. Strictly prohibited.`,
          ],
        };
      }
    }
    if (JS_INLINE_CODE_BINARIES.has(binary)) {
      const inlineCodeToken = findJsInlineCodeToken(args);
      if (inlineCodeToken) {
        return {
          allowed: false,
          reason: `Inline code evaluation flag (-e/--eval/--print) is prohibited for ${binary}`,
          risk: 'high',
          riskReasons: [
            `'${binary} ${inlineCodeToken}' executes arbitrary inline code. Strictly prohibited.`,
          ],
        };
      }
    }

    // 4b. Reject npx/npm exec command-string execution (-c, --call)
    const isNpmExec = binary === 'npm' && (args[0] === 'exec' || args[0] === 'x');
    if (binary === 'npx' || isNpmExec) {
      const callToken = findNpmCallToken(isNpmExec ? args.slice(1) : args);
      if (callToken) {
        return {
          allowed: false,
          reason: `Inline command execution flag (-c/--call) is prohibited for ${binary === 'npm' ? 'npm exec' : binary}`,
          risk: 'high',
          riskReasons: [
            `'${binary} ${callToken}' runs an arbitrary command string, which bypasses the binary allowlist. Strictly prohibited.`,
          ],
        };
      }
    }

    // 5. Reject unvetted remote downloads and URLs
    for (const arg of args) {
      if (
        /^(?:https?|ftp|git|ssh):\/\//i.test(arg) ||
        arg.includes('://') ||
        /\b(?:https?|ftp):\/\//i.test(arg)
      ) {
        return {
          allowed: false,
          reason: `Unvetted remote downloads and URLs are not permitted in fix commands: '${arg}'`,
          risk: 'high',
          riskReasons: [`Remote URL in argument '${arg}' may trigger unvetted network download.`],
        };
      }
    }

    // 6. Path containment checks on every substring a binary may read as a path
    for (const { token, value } of argumentPathCandidates(args)) {
      if (value.length === 0) continue;

      const isPathLike = isPathLikeArgument(this.workspaceRoot, value);

      if (isPathLike && isOutsideWorkspace(this.workspaceRoot, value)) {
        const attached = token === value ? '' : ` (attached value '${value}')`;
        return {
          allowed: false,
          reason: `Workspace escape attempt detected in argument: '${token}'${attached} (resolves outside workspace root)`,
          risk: 'high',
          riskReasons: [
            `Argument '${token}' resolves outside the workspace root. Path traversal is prohibited.`,
          ],
        };
      }
    }

    // 6b. Reject arguments the host's shell would expand before the binary sees them
    for (const arg of args) {
      if (hasShellExpansion(arg)) {
        return {
          allowed: false,
          reason: `Shell-expandable path segment in argument: '${arg}' (resolves outside the workspace once the host's shell expands it)`,
          risk: 'high',
          riskReasons: [
            `Argument '${arg}' contains a shell expansion (\`~\` or \`$VAR\`), so the path it names cannot be containment-checked. Prohibited.`,
          ],
        };
      }
    }

    // 7. Context-aware risk assessment (Phase 4)
    const { risk, riskReasons } = assessRisk(binary, args);

    return {
      allowed: true,
      parsed: { binary, args },
      risk,
      riskReasons,
    };
  }

  /**
   * Reads approvals-resolved.jsonl and checks if a command has a matching resolved entry.
   * This is used only as an audit-trail check; it does NOT authorize CoMemor to execute anything.
   * Hardened against malformed JSON lines and approval ID hijacking.
   */
  hasResolvedApproval(commandString: string, approvalId?: string): boolean {
    const resolvedPath = path.join(this.memoryDir, 'approvals-resolved.jsonl');
    if (!fs.existsSync(resolvedPath)) {
      return false;
    }

    try {
      const content = fs.readFileSync(resolvedPath, 'utf8');
      const lines = content.split('\n').filter((l) => l.trim().length > 0);
      // The file is an append-only audit log: the latest matching decision wins,
      // so a later reject/deny revokes an earlier approve (and vice versa).
      let latestDecision: 'approve' | 'reject' | 'deny' | undefined;
      for (const line of lines) {
        try {
          const parsed: unknown = JSON.parse(line);
          if (typeof parsed !== 'object' || parsed === null) {
            continue;
          }
          const record = parsed as Record<string, unknown>;
          if (
            typeof record.command !== 'string' ||
            typeof record.approvalId !== 'string' ||
            (record.decision !== 'approve' &&
              record.decision !== 'reject' &&
              record.decision !== 'deny')
          ) {
            continue; // Skip malformed lines
          }

          const commandMatches = record.command.trim() === commandString.trim();
          const idMatches = approvalId ? record.approvalId === approvalId : true;
          if (commandMatches && idMatches) {
            latestDecision = record.decision;
          }
        } catch {
          // Skip corrupted line and continue evaluating
          continue;
        }
      }
      return latestDecision === 'approve';
    } catch {
      return false;
    }

    return false;
  }

  /**
   * Queues an approval request in .agent-memory/approvals-pending.jsonl.
   * Redacts sensitive data before writing.
   */
  queueApproval(
    commandString: string,
    risk: Risk,
    recordId?: string,
    riskReasons: string[] = [],
  ): string {
    const pendingPath = path.join(this.memoryDir, 'approvals-pending.jsonl');
    const dir = path.dirname(pendingPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const approvalId = `appr_${uuidv4().replace(/-/g, '').slice(0, 12)}`;
    const entry = {
      approvalId,
      createdAt: new Date().toISOString(),
      requestedCommand: redactSensitiveData(commandString),
      recordId: recordId ?? null,
      risk: {
        level: risk,
        reasons: riskReasons,
      },
      reason: 'Requires human operator review before execution by host agent/IDE',
      status: 'pending',
    };

    appendLockedJsonlSync(pendingPath, entry);
    return approvalId;
  }

  /**
   * Evaluates verify_fix under policy.
   * Server-side in-process live execution has been completely removed.
   * Returns a structured command proposal and policy assessment.
   * Actual execution remains strictly with the host agent or IDE.
   *
   * Phase 4: response includes riskReasons for transparency.
   * Language like "sandboxed" or "safe to execute" is never used.
   */
  async verifyFix(
    commandString: string,
    dryRun = true,
    recordId?: string,
  ): Promise<VerifyFixOutput> {
    await Promise.resolve();
    const policy = this.validateCommand(commandString);

    if (!policy.allowed || !policy.parsed) {
      return {
        status: 'dry_run_denied',
        proposedCommand: redactSensitiveData(commandString),
        risk: policy.risk,
        policyReason: policy.reason ?? 'Command violates safety policy',
        requiresHostConfirmation: true,
        executedByServer: false,
      };
    }

    if (dryRun) {
      const riskSummary = policy.riskReasons?.join(' ') ?? `Risk level: ${policy.risk}`;
      return {
        status: 'dry_run_allowed',
        proposedCommand: redactSensitiveData(commandString),
        parsed: policy.parsed,
        risk: policy.risk,
        policyReason: `Policy assessment: ${riskSummary} This is a proposal for host-agent review — not proof that execution is safe.`,
        requiresHostConfirmation: true,
        executedByServer: false,
      };
    }

    // Live execution requested: Server-side execution is removed.
    const approvalId = this.queueApproval(
      commandString,
      policy.risk,
      recordId,
      policy.riskReasons ?? [],
    );
    return {
      status: 'pending_approval',
      approvalId,
      proposedCommand: redactSensitiveData(commandString),
      parsed: policy.parsed,
      risk: policy.risk,
      policyReason:
        'Live server-side execution has been removed. Proposal logged to approvals-pending.jsonl for operator review. Execute via host agent/IDE under its own approval flow.',
      requiresHostConfirmation: true,
      executedByServer: false,
    };
  }
}
