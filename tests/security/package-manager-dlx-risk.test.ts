// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * `pnpm dlx` and `yarn dlx` fetch a package that is not installed in the
 * project and execute it, which is the same remote-execution class as `npx`
 * and `bunx`. They were reported as low risk with the generic "passes static
 * policy checks" reason, so a host agent reviewing the proposal saw no warning.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CommandPolicyEngine } from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-dlx-test-'));
}

describe('CommandPolicyEngine — pnpm/yarn dlx risk', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rates pnpm dlx and yarn dlx as high risk with a remote-execution reason', () => {
    for (const cmd of ['pnpm dlx some-pkg', 'yarn dlx some-pkg', 'pnpm dlx cowsay hi']) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be a proposal`).toBe(true);
      expect(result.risk, `Expected "${cmd}" to be high risk`).toBe('high');
      expect(result.riskReasons?.join(' ')).toContain('not installed in this project');
    }
  });

  it('matches the risk already assigned to npx and bunx', () => {
    const npx = engine.validateCommand('npx cowsay hi');
    const pnpm = engine.validateCommand('pnpm dlx cowsay');
    expect(npx.risk).toBe('high');
    expect(pnpm.risk).toBe(npx.risk);
  });

  it('keeps the other pnpm and yarn subcommands unchanged', () => {
    expect(engine.validateCommand('pnpm install').risk).toBe('medium');
    expect(engine.validateCommand('yarn add left-pad').risk).toBe('medium');
    expect(engine.validateCommand('pnpm run build').risk).toBe('medium');
    expect(engine.validateCommand('yarn test').risk).toBe('low');
  });
});
