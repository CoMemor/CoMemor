// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * `python -` reads the program from standard input. The inline-code rule
 * rejected `-c` but allowed `-`, which is the same thing by another route:
 * CPython's own documentation describes `-` as reading commands from stdin.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommandPolicyEngine, parsePythonInvocation } from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-stdin-script-'));
}

describe('parsePythonInvocation — stdin program', () => {
  it('reports the stdin token', () => {
    expect(parsePythonInvocation(['-']).stdinToken).toBe('-');
    expect(parsePythonInvocation(['-u', '-']).stdinToken).toBe('-');
  });

  it('does not report a stdin program for a real script path', () => {
    expect(parsePythonInvocation(['-']).stdinToken).toBe('-');
    expect(parsePythonInvocation(['app.py']).stdinToken).toBeUndefined();
  });
});

describe('CommandPolicyEngine — python reads the program from stdin', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks python - and python3 -', () => {
    for (const cmd of ['python -', 'python3 -', 'python3 -u -']) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Reading a program from stdin');
    }
  });

  it('leaves script and module invocations unchanged', () => {
    expect(engine.validateCommand('python src/app.py').allowed).toBe(true);
    expect(engine.validateCommand('python3 -m pytest').allowed).toBe(true);
  });
});
