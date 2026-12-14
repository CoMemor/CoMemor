// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * npx / npm exec `-c` / `--call` runs an arbitrary command string inside a
 * shell. The string can name any binary, so it bypasses the allowlist
 * (`npx -c 'cat /etc/shadow'` was allowed). These tests pin the rejection.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommandPolicyEngine } from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-npx-test-'));
}

describe('CommandPolicyEngine — npx/npm exec -c/--call', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks the command-string flag in every form', () => {
    const blocked = [
      "npx -c 'cat /etc/shadow'",
      "npx --call 'echo hi'",
      "npx --call='echo hi'",
      "npx -qc 'echo hi'",
      "npm exec -c 'cat /etc/passwd'",
      "npm x --call 'cat /etc/passwd'",
      "npm exec --package=foo -c 'echo hi'",
    ];

    for (const cmd of blocked) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Inline command execution flag (-c/--call)');
    }
  });

  it('keeps ordinary npx and npm exec usage allowed', () => {
    const allowed = [
      'npx --yes cowsay hi',
      'npx -p cowsay cowsay hi',
      'npm exec --package=foo -- foo',
      'npm run build',
      'npm test',
      'npm install',
    ];

    for (const cmd of allowed) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be allowed: ${result.reason}`).toBe(true);
    }
  });

  it('does not apply the npm rule to other binaries that use -c', () => {
    // pytest's -c names a config file, not a command string.
    expect(engine.validateCommand('pytest -c pytest.ini').allowed).toBe(true);
    // python's -c is inline code and stays blocked for its own reason.
    const python = engine.validateCommand('python -c "print(1)"');
    expect(python.allowed).toBe(false);
    expect(python.reason).toContain('Inline code execution flag');
  });
});
