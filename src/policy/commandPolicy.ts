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
import { redactCommandArg, redactSensitiveData } from '../core/redact.js';
import { MEMORY_DIR_NAME, resolveDefaultMemoryDir } from '../core/memoryDir.js';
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
  /\0/, // NUL byte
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
const VALUE_TAKING_LEADING_FLAGS = new Set([
  '--prefix',
  '--dir',
  '--cwd',
  '-C',
  '--registry',
  '--config',
  '--userconfig',
  '--cache',
  '--workspace',
  '-w',
  '--filter',
  '-F',
  '--manifest-path',
  '--target-dir',
  '--package',
  '--store-dir',
  '--logs-dir',
  '--env-file',
  '--script-shell',
  '--node-options',
  '--node-option',
]);

const NODE_OPTIONS_FLAG_RE = /^--node-o(?:p(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?$/i;

function isNodeOptionsFlagName(flag: string): boolean {
  return NODE_OPTIONS_FLAG_RE.test(flag);
}

const BLOCKED_NODE_OPTIONS_FLAGS = new Set([
  '--require',
  '--preload',
  '--import',
  '--loader',
  '--experimental-loader',
  '--experimental-policy',
  '--policy-integrity',
  '--experimental-network-imports',
  '--security-revert',
  '--eval',
  '--print',
  '--env-file',
  '--env-file-if-exists',
  '--openssl-config',
  '--inspect',
  '--inspect-brk',
  '--inspect-port',
  '--inspect-wait',
  '--redirect-warnings',
  '--diagnostic-dir',
  '--report-dir',
  '--report-directory',
  '--report-filename',
  '--localstorage-file',
  '--cpu-prof',
  '--cpu-prof-dir',
  '--heap-prof',
  '--heap-prof-dir',
  '--prof',
  '--test-reporter',
  '--test-reporter-destination',
  '--test-global-setup',
]);

function hasLeadingFlag(args: string[], predicate: (flagName: string) => boolean): boolean {
  for (const arg of args) {
    if (arg === '--') break;
    const eqIdx = arg.indexOf('=');
    const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    if (predicate(flagName)) {
      return true;
    }
  }
  return false;
}

function hasNodeOptionsFlag(args: string[]): boolean {
  return hasLeadingFlag(args, isNodeOptionsFlagName);
}

function hasScriptShellFlag(args: string[]): boolean {
  return hasLeadingFlag(args, (flag) => flag.toLowerCase() === '--script-shell');
}

function isRemoteUrlOrVcsSpec(cand: string): boolean {
  return (
    /^(?:https?|ftp|git|ssh):\/\//i.test(cand) ||
    cand.includes('://') ||
    /\b(?:https?|ftp):\/\//i.test(cand) ||
    /^(?:github|gitlab|bitbucket|gist):/i.test(cand) ||
    /^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+:[^\s]+/.test(cand)
  );
}

function validateNodeOptionsValue(
  rawValue: string | undefined,
  binary: string,
  workspaceRoot: string,
): { ok: true } | { ok: false; reason: string; riskReasons: string[] } {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    return {
      ok: false,
      reason: `Incomplete or empty '--node-options' flag is prohibited for ${binary}`,
      riskReasons: [
        `'${binary} --node-options' without an explicit valid value cannot be safely assessed.`,
      ],
    };
  }

  const inner = tokenizeCommand(rawValue);
  if (!inner.ok) {
    return {
      ok: false,
      reason: `Malformed '--node-options' value for ${binary}: ${inner.error}`,
      riskReasons: [`Malformed '--node-options' value: ${inner.error}`],
    };
  }

  for (const tok of inner.tokens) {
    const rawFlag = tok.includes('=') ? tok.slice(0, tok.indexOf('=')) : tok;
    const normFlag = rawFlag.replace(/_/g, '-').toLowerCase();

    const isBlockedShort =
      !tok.startsWith('--') &&
      (/^-[rep]/.test(tok) || (/^-[a-zA-Z]+$/.test(tok) && /[rep]/.test(tok.slice(1))));

    if (
      BLOCKED_NODE_OPTIONS_FLAGS.has(normFlag) ||
      isNodeOptionsFlagName(normFlag) ||
      isBlockedShort
    ) {
      return {
        ok: false,
        reason: `Preload/eval/config flag '${rawFlag}' inside '--node-options' is prohibited for ${binary}`,
        riskReasons: [
          `'${binary} --node-options' passes '${rawFlag}', which can preload or execute arbitrary code or alter runtime security configuration.`,
        ],
      };
    }

    const candidates = tok.includes('=') ? [tok.slice(tok.indexOf('=') + 1)] : [tok];
    for (const cand of candidates) {
      if (isRemoteUrlOrVcsSpec(cand)) {
        return {
          ok: false,
          reason: `Unvetted remote downloads and URLs are not permitted in '--node-options': '${tok}'`,
          riskReasons: [
            `Remote URL or VCS spec '${tok}' inside '--node-options' may trigger unvetted network download.`,
          ],
        };
      }
      if (
        /^~(?:[\\/]|$|[a-zA-Z0-9_.-]+[\\/])/.test(cand) ||
        /\$[A-Za-z_{]/.test(cand) ||
        /%[A-Za-z_][A-Za-z0-9_]*%/.test(cand)
      ) {
        return {
          ok: false,
          reason: `Workspace escape attempt detected in '--node-options': '${tok}' (shell or home-directory expansion is prohibited)`,
          riskReasons: [
            `Argument '${tok}' inside '--node-options' uses shell variable or home-directory expansion that cannot be verified within workspace root.`,
          ],
        };
      }
      if (cand.startsWith('-') && !cand.includes('/') && !cand.includes('\\')) continue;
      const pathCand = cand.replace(/^file:/i, '');
      if (
        isPathLikeArgument(workspaceRoot, pathCand) &&
        isOutsideWorkspace(workspaceRoot, pathCand)
      ) {
        return {
          ok: false,
          reason: `Workspace escape attempt detected in '--node-options': '${tok}' (resolves outside workspace root)`,
          riskReasons: [
            `Argument '${tok}' inside '--node-options' resolves outside the workspace root. Path traversal is prohibited.`,
          ],
        };
      }
    }
  }

  return { ok: true };
}

function findSubcommand(
  args: string[],
  binary?: string,
): { sub: string | undefined; subIndex: number } {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg || arg === '--') break;
    if (binary === 'cargo' && arg.startsWith('+') && arg.length > 1) {
      continue; // Skip Cargo toolchain selector (e.g. +nightly, +stable)
    }
    if (arg.startsWith('-')) {
      if (
        !arg.includes('=') &&
        (VALUE_TAKING_LEADING_FLAGS.has(arg) || isNodeOptionsFlagName(arg))
      ) {
        i++; // Skip the flag's argument value
      }
      continue;
    }
    return { sub: arg.toLowerCase(), subIndex: i };
  }
  return { sub: undefined, subIndex: -1 };
}

function assessRisk(binary: string, args: string[]): RiskAssessment {
  const reasons: string[] = [];
  let risk: Risk = 'low';

  const { sub, subIndex } = findSubcommand(args, binary);
  const subArgs = subIndex >= 0 ? args.slice(subIndex + 1) : args;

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
      if (sub === 'x') {
        risk = 'high';
        reasons.push(
          `'npm x' downloads and executes remote packages without prior install verification. ` +
            `Review the package source before running.`,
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
          `'npm ${sub}' executes repository-controlled project scripts defined in package.json. ` +
            `The script content is not inspected by this policy engine.`,
        );
      } else if (sub === 'pkg' && subArgs[0]?.toLowerCase() === 'set') {
        risk = 'medium';
        reasons.push(
          `'npm pkg set' modifies package.json fields including scripts and lifecycle hooks.`,
        );
      }
      break;

    case 'pnpm':
      if (sub === 'dlx') {
        risk = 'high';
        reasons.push(
          `'pnpm dlx' downloads and executes remote packages without prior install verification. ` +
            `Review the package source before running.`,
        );
      } else if (sub === 'install' || sub === 'i' || sub === 'add') {
        risk = 'medium';
        reasons.push(
          `'pnpm install/add' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run' || sub === 'exec') {
        risk = 'medium';
        reasons.push(`'pnpm ${sub}' executes repository-controlled project scripts.`);
      }
      break;

    case 'yarn':
      if (sub === 'dlx') {
        risk = 'high';
        reasons.push(
          `'yarn dlx' downloads and executes remote packages without prior install verification. ` +
            `Review the package source before running.`,
        );
      } else if (sub === 'add' || sub === 'install') {
        risk = 'medium';
        reasons.push(
          `'yarn add/install' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run' || sub === 'exec') {
        risk = 'medium';
        reasons.push(`'yarn ${sub}' executes repository-controlled project scripts.`);
      }
      break;

    case 'bun':
      if (sub === 'x') {
        risk = 'high';
        reasons.push(
          `'bun x' downloads and executes remote packages without prior install verification. ` +
            `Review the package source before running.`,
        );
      } else if (sub === 'add' || sub === 'install') {
        risk = 'medium';
        reasons.push(
          `'bun add/install' executes package lifecycle scripts controlled by package authors.`,
        );
      } else if (sub === 'run' || sub === 'exec') {
        risk = 'medium';
        reasons.push(`'bun ${sub}' executes repository-controlled project scripts.`);
      }
      break;

    case 'python':
    case 'python3':
      // Check for script argument (not -m flag)
      if (args.some((a) => !a.startsWith('-') && (a.endsWith('.py') || a.includes('/')))) {
        risk = 'medium';
        reasons.push(
          `Invoking a Python script file executes arbitrary code at the discretion of that script's author.`,
        );
      } else if (args.some((a) => a === '-m' || (/^-[a-zA-Z]*m/.test(a) && !a.startsWith('--')))) {
        risk = 'medium';
        reasons.push(
          `'python -m <module>' executes a Python module that may perform arbitrary operations.`,
        );
      }
      break;

    case 'go':
      if (sub === 'run') {
        risk = 'medium';
        reasons.push(
          `'go run' compiles and immediately executes Go source files. ` +
            `The compiled program may perform arbitrary operations.`,
        );
      } else if (sub === 'test' && subArgs.some((a) => a === '-exec' || a.startsWith('-exec='))) {
        risk = 'high';
        reasons.push(
          `'go test -exec' invokes an arbitrary executable to run compiled test binaries.`,
        );
      }
      break;

    case 'cargo':
      if (sub === 'install') {
        risk = 'high';
        reasons.push(
          `'cargo install' downloads and compiles arbitrary crates (executing build.rs build scripts ` +
            `and procedural macros) and installs executable binaries into your Cargo bin directory. ` +
            `Review the crate source before running.`,
        );
      } else if (sub === 'build' || sub === 'check' || sub === 'run' || sub === 'test') {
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

  if (['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx'].includes(binary) && hasNodeOptionsFlag(args)) {
    if (risk === 'low') {
      risk = 'medium';
    }
    reasons.push(
      `'--node-options' passes runtime flags to spawned Node.js processes. Review the flags before running.`,
    );
  }
  if (['npm', 'npx', 'pnpm', 'yarn'].includes(binary) && hasScriptShellFlag(args)) {
    if (risk === 'low') {
      risk = 'medium';
    }
    reasons.push(
      `'--script-shell' overrides the shell binary used to execute package scripts. Review the shell target before running.`,
    );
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
    // Reject all Windows drive-relative paths (e.g. `C:secret.txt` or `D:secret.txt`)
    // because they resolve against the process's per-drive CWD, not necessarily workspaceRoot.
    if (isWindowsDriveRelativePath(candidate) && !isWindowsDrivePath(candidate)) {
      return true;
    }
    const normRoot = path.win32.resolve(workspaceRoot);
    if (candIsWin && candidate.charAt(0).toLowerCase() !== normRoot.charAt(0).toLowerCase()) {
      return true;
    }
    const normCand = candidate.replace(/\//g, '\\');
    const resolved = path.win32.resolve(normRoot, normCand);
    const relative = path.win32.relative(normRoot.toLowerCase(), resolved.toLowerCase());
    return relative === '..' || relative.startsWith('..\\') || path.win32.isAbsolute(relative);
  }

  const normRoot = path.posix.resolve(workspaceRoot);
  const normCand = candidate.replace(/\\/g, '/');
  const resolved = path.posix.resolve(normRoot, normCand);
  const relative = path.posix.relative(normRoot, resolved);
  return relative === '..' || relative.startsWith('../') || path.posix.isAbsolute(relative);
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
    if (isWindowsDrivePath(workspaceRoot) && process.platform !== 'win32') {
      this.workspaceRoot = path.win32.resolve(workspaceRoot);
      this.memoryDir = memoryDir ?? path.win32.join(this.workspaceRoot, MEMORY_DIR_NAME);
    } else {
      this.workspaceRoot = path.resolve(workspaceRoot);
      this.memoryDir =
        memoryDir ?? resolveDefaultMemoryDir(this.workspaceRoot, { migrate: false }).memoryDir;
    }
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

    // 3b. Reject path-like or shell-expanded binary invocations resolving outside the workspace
    if (
      /^~(?:[\\/]|$|[a-zA-Z0-9_.-]+[\\/])/.test(rawBinary) ||
      /\$[A-Za-z_{]/.test(rawBinary) ||
      /%[A-Za-z_][A-Za-z0-9_]*%/.test(rawBinary)
    ) {
      return {
        allowed: false,
        reason: `Workspace escape attempt detected in binary path: '${rawBinary}' (shell or home-directory expansion is prohibited)`,
        risk: 'high',
        riskReasons: [
          `Binary path '${rawBinary}' uses shell variable or home-directory expansion that cannot be verified within workspace root.`,
        ],
      };
    }

    if (
      isPathLikeArgument(this.workspaceRoot, rawBinary) &&
      isOutsideWorkspace(this.workspaceRoot, rawBinary)
    ) {
      return {
        allowed: false,
        reason: `Workspace escape attempt detected in binary path: '${rawBinary}' (resolves outside workspace root)`,
        risk: 'high',
        riskReasons: [
          `Binary path '${rawBinary}' resolves outside the workspace root. Path traversal is prohibited.`,
        ],
      };
    }

    // 4. Reject inline code execution, stdin execution, and preload flags before `--`
    const doubleDashIdx = args.indexOf('--');
    const optionArgs = doubleDashIdx === -1 ? args : args.slice(0, doubleDashIdx);

    if (['python', 'python3', 'python2'].includes(binary)) {
      for (const arg of optionArgs) {
        if (arg === '-') {
          return {
            allowed: false,
            reason: `Stdin script execution ('-') is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [
              `'${binary} -' executes arbitrary code read from stdin. Strictly prohibited.`,
            ],
          };
        }
        if (arg === '-c' || arg.startsWith('-c=') || (/^-c./.test(arg) && !arg.startsWith('--'))) {
          return {
            allowed: false,
            reason: `Inline code execution flag (-c) is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [`'${binary} -c' executes arbitrary inline code. Strictly prohibited.`],
          };
        }
        if (/^-[a-zA-Z]+$/.test(arg)) {
          const flags = arg.slice(1);
          for (const ch of flags) {
            if (ch === 'm' || ch === 'W' || ch === 'X' || ch === 'Q') {
              break; // Remaining chars belong to this option's value
            }
            if (ch === 'c') {
              return {
                allowed: false,
                reason: `Inline code execution flag (-c) in option cluster '${arg}' is prohibited for ${binary}`,
                risk: 'high',
                riskReasons: [
                  `'${binary} ${arg}' executes arbitrary inline code. Strictly prohibited.`,
                ],
              };
            }
          }
        }
      }
    }
    if (['node', 'bun', 'bunx'].includes(binary)) {
      for (const arg of optionArgs) {
        if (arg === '-' && binary !== 'bunx') {
          return {
            allowed: false,
            reason: `Stdin script execution ('-') is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [
              `'${binary} -' executes arbitrary code read from stdin. Strictly prohibited.`,
            ],
          };
        }
        const isEval =
          arg === '-e' ||
          arg === '--eval' ||
          arg.startsWith('--eval=') ||
          (!arg.startsWith('--') &&
            (arg.startsWith('-e') || (/^-[a-zA-Z]+$/.test(arg) && arg.slice(1).includes('e'))));
        if (isEval) {
          return {
            allowed: false,
            reason: `Inline code evaluation flag (-e/--eval) is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [
              `'${binary} ${arg}' executes arbitrary inline code. Strictly prohibited.`,
            ],
          };
        }
        const isPrint =
          arg === '-p' ||
          arg === '--print' ||
          arg.startsWith('--print=') ||
          (!arg.startsWith('--') &&
            (arg.startsWith('-p') || (/^-[a-zA-Z]+$/.test(arg) && arg.slice(1).includes('p'))));
        if (isPrint) {
          return {
            allowed: false,
            reason: `Inline code evaluation flag (-p/--print) is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [
              `'${binary} ${arg}' executes arbitrary inline code. Strictly prohibited.`,
            ],
          };
        }
        const isPreload =
          arg === '-r' ||
          arg === '--preload' ||
          arg.startsWith('--preload=') ||
          arg === '--require' ||
          arg.startsWith('--require=') ||
          arg === '--import' ||
          arg.startsWith('--import=') ||
          arg === '--loader' ||
          arg.startsWith('--loader=') ||
          arg === '--experimental-loader' ||
          arg.startsWith('--experimental-loader=') ||
          (!arg.startsWith('--') &&
            (/^-[r]/.test(arg) || (/^-[a-zA-Z]+$/.test(arg) && arg.slice(1).includes('r'))));
        if (isPreload) {
          return {
            allowed: false,
            reason: `Module preload flag (-r/--preload/--require/--import/--loader) is prohibited for ${binary}`,
            risk: 'high',
            riskReasons: [
              `'${binary} ${arg}' preloads arbitrary code before execution. Strictly prohibited.`,
            ],
          };
        }
      }
    }
    if (['npm', 'npx', 'pnpm', 'yarn', 'bun', 'bunx'].includes(binary)) {
      for (let i = 0; i < optionArgs.length; i++) {
        const arg = optionArgs[i] ?? '';
        const eqIdx = arg.indexOf('=');
        const flagName = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
        let optVal: string | undefined;
        let isNodeOpt = false;
        if (eqIdx === -1 && isNodeOptionsFlagName(flagName)) {
          isNodeOpt = true;
          optVal = optionArgs[i + 1];
          i++;
        } else if (eqIdx !== -1 && isNodeOptionsFlagName(flagName)) {
          isNodeOpt = true;
          optVal = arg.slice(eqIdx + 1);
        }
        if (isNodeOpt) {
          const check = validateNodeOptionsValue(optVal, binary, this.workspaceRoot);
          if (!check.ok) {
            return {
              allowed: false,
              reason: check.reason,
              risk: 'high',
              riskReasons: check.riskReasons,
            };
          }
        }
      }
    }

    // 5. Reject unvetted remote downloads, URLs, and VCS shorthand specs (including --flag=value)
    for (const arg of args) {
      const urlCandidates = arg.includes('=') ? [arg, arg.slice(arg.indexOf('=') + 1)] : [arg];
      for (const cand of urlCandidates) {
        if (isRemoteUrlOrVcsSpec(cand)) {
          return {
            allowed: false,
            reason: `Unvetted remote downloads and URLs are not permitted in fix commands: '${arg}'`,
            risk: 'high',
            riskReasons: [`Remote URL in argument '${arg}' may trigger unvetted network download.`],
          };
        }
      }
    }

    // 6. Shell expansion & path containment checks on all arguments
    for (const arg of args) {
      const candidates = arg.includes('=') ? [arg.slice(arg.indexOf('=') + 1)] : [arg];
      for (const cand of candidates) {
        // Reject home-directory and shell variable expansion vectors
        if (
          /^~(?:[\\/]|$|[a-zA-Z0-9_.-]+[\\/])/.test(cand) ||
          /\$[A-Za-z_{]/.test(cand) ||
          /%[A-Za-z_][A-Za-z0-9_]*%/.test(cand)
        ) {
          return {
            allowed: false,
            reason: `Workspace escape attempt detected in argument: '${arg}' (shell or home-directory expansion is prohibited)`,
            risk: 'high',
            riskReasons: [
              `Argument '${arg}' uses shell variable or home-directory expansion that cannot be verified within workspace root.`,
            ],
          };
        }

        if (cand.startsWith('-') && !cand.includes('/') && !cand.includes('\\')) continue;

        // Also inspect attached short-flag paths such as `-p/etc/passwd` or `-C../out`
        const attachedFlagMatch = !cand.startsWith('--') ? /^-[a-zA-Z](.+)$/.exec(cand) : null;
        const unwrappedFlag =
          attachedFlagMatch?.[1] && isPathLikeArgument(this.workspaceRoot, attachedFlagMatch[1])
            ? attachedFlagMatch[1]
            : cand;

        // Strip npm/pnpm/yarn `file:` local dependency prefix before checking workspace containment
        const pathCand = unwrappedFlag.replace(/^file:/i, '');

        const isPathLike = isPathLikeArgument(this.workspaceRoot, pathCand);

        if (isPathLike && isOutsideWorkspace(this.workspaceRoot, pathCand)) {
          return {
            allowed: false,
            reason: `Workspace escape attempt detected in argument: '${arg}' (resolves outside workspace root)`,
            risk: 'high',
            riskReasons: [
              `Argument '${arg}' resolves outside the workspace root. Path traversal is prohibited.`,
            ],
          };
        }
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
          const idMatches = approvalId !== undefined ? record.approvalId === approvalId : true;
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
  }

  /**
   * Queues an approval request in .comemor/approvals-pending.jsonl.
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
        reasons: riskReasons.map((r) => redactSensitiveData(r)),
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
        policyReason: redactSensitiveData(policy.reason ?? 'Command violates safety policy'),
        requiresHostConfirmation: true,
        executedByServer: false,
      };
    }

    const redactedParsed = {
      binary: policy.parsed.binary,
      args: policy.parsed.args.map((a) => redactCommandArg(a)),
    };

    if (dryRun) {
      const riskSummary = redactSensitiveData(
        policy.riskReasons?.join(' ') ?? `Risk level: ${policy.risk}`,
      );
      return {
        status: 'dry_run_allowed',
        proposedCommand: redactSensitiveData(commandString),
        parsed: redactedParsed,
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
      parsed: redactedParsed,
      risk: policy.risk,
      policyReason:
        'Live server-side execution has been removed. Proposal logged to approvals-pending.jsonl for operator review. Execute via host agent/IDE under its own approval flow.',
      requiresHostConfirmation: true,
      executedByServer: false,
    };
  }
}
