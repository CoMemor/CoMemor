// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * `bun x` is the short form of `bunx`, and `npm x` is the alias for
 * `npm exec`. Both run a package that may not be installed, but assessRisk()
 * returned `low` with the generic "passes static policy checks" reason.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommandPolicyEngine } from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-exec-risk-'));
}

describe('CommandPolicyEngine — package-manager exec aliases', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rates bun x as high risk, like bunx', () => {
    const bunX = engine.validateCommand('bun x cowsay');
    expect(bunX.allowed).toBe(true);
    expect(bunX.risk).toBe('high');
    expect(bunX.riskReasons?.join(' ')).toContain("'bun x'");

    const bunx = engine.validateCommand('bunx cowsay');
    expect(bunX.risk).toBe(bunx.risk);
  });

  it('rates npm x and npm exec as high risk, like npx', () => {
    for (const cmd of ['npm x cowsay', 'npm exec --package=foo -- foo']) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be a proposal`).toBe(true);
      expect(result.risk, `Expected "${cmd}" to be high risk`).toBe('high');
      expect(result.riskReasons?.join(' ')).toContain('may not be installed in this project');
    }
    expect(engine.validateCommand('npx cowsay').risk).toBe('high');
  });

  it('keeps the other bun and npm subcommands unchanged', () => {
    expect(engine.validateCommand('bun add vite').risk).toBe('medium');
    expect(engine.validateCommand('bun run dev').risk).toBe('medium');
    expect(engine.validateCommand('npm install').risk).toBe('medium');
    expect(engine.validateCommand('npm test').risk).toBe('low');
  });
});
