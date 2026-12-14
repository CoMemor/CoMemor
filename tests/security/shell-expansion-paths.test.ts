// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * CoMemor never runs a shell, but the host agent executes the proposal under
 * its own shell, which is why `;`, `|` and `$(...)` are already prohibited.
 * `~/x` and `$HOME/x` are the same class: the shell expands them after the
 * containment check has resolved them as harmless relative paths.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommandPolicyEngine, hasShellExpansion } from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-shell-expansion-'));
}

describe('hasShellExpansion', () => {
  it('detects home-relative and variable-expanded paths', () => {
    for (const arg of [
      '~/evil.py',
      '~root/evil.py',
      '~\\evil.py',
      '$HOME/evil.py',
      '${HOME}/x',
      'x/$DIR/y',
    ]) {
      expect(hasShellExpansion(arg), `expected expansion in ${arg}`).toBe(true);
    }
  });

  it('leaves ordinary arguments alone', () => {
    for (const arg of ['src/app.py', './tsconfig.json', '--flag=value', 'a-b_c', 'tests/unit']) {
      expect(hasShellExpansion(arg), `expected no expansion in ${arg}`).toBe(false);
    }
  });
});

describe('CommandPolicyEngine — shell-expandable paths', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks paths that only resolve outside once the shell expands them', () => {
    const escaping = [
      'python $HOME/evil.py',
      'python ${HOME}/evil.py',
      'python ~/evil.py',
      'pytest ~/outside/test_a.py',
      'tsc --project=$PWD/tsconfig.json',
    ];

    for (const cmd of escaping) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Shell-expandable path segment');
    }
  });

  it('keeps ordinary relative and absolute-inside paths allowed', () => {
    const allowed = [
      'python src/app.py',
      'npm test ./src/index.ts',
      'tsc --project=./tsconfig.json',
      'npm run build --silent',
      'pytest -k fast',
    ];

    for (const cmd of allowed) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be allowed: ${result.reason}`).toBe(true);
    }
  });
});
