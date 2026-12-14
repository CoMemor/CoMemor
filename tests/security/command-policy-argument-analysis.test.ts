// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Regression tests for structural argument analysis in CommandPolicyEngine.
 *
 * Covers:
 *  - positional arguments whose path contains `=` (#51)
 *  - attached (`-cprint(1)`) and clustered (`-Ic`) inline code flags (#50)
 *  - traversal hidden in an attached short-option value (`-p../../etc/x`)
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CommandPolicyEngine,
  argumentPathCandidates,
  parsePythonInvocation,
  findJsInlineCodeToken,
} from '../../src/policy/commandPolicy.js';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cpe-args-test-'));
}

describe('argumentPathCandidates', () => {
  it('yields the inline value of a long option', () => {
    expect(argumentPathCandidates(['--project=../x/tsconfig.json'])).toEqual([
      { token: '--project=../x/tsconfig.json', value: '../x/tsconfig.json' },
    ]);
  });

  it('yields every suffix of a short-option cluster', () => {
    expect(argumentPathCandidates(['-p../x'])).toEqual([
      { token: '-p../x', value: 'p../x' },
      { token: '-p../x', value: '../x' },
    ]);
  });

  it('yields the whole positional token and the text after the first "="', () => {
    expect(argumentPathCandidates(['out=../x/gen.py'])).toEqual([
      { token: 'out=../x/gen.py', value: 'out=../x/gen.py' },
      { token: 'out=../x/gen.py', value: '../x/gen.py' },
    ]);
  });

  it('treats everything after a "--" separator as positional', () => {
    expect(argumentPathCandidates(['--', '-not-a-flag.py'])).toEqual([
      { token: '-not-a-flag.py', value: '-not-a-flag.py' },
    ]);
  });
});

describe('parsePythonInvocation', () => {
  it('finds plain, attached and clustered inline code flags', () => {
    expect(parsePythonInvocation(['-c', 'print(1)']).inlineCodeToken).toBe('-c');
    expect(parsePythonInvocation(['-cprint(1)']).inlineCodeToken).toBe('-cprint(1)');
    expect(parsePythonInvocation(['-Ic', 'print(1)']).inlineCodeToken).toBe('-Ic');
    expect(parsePythonInvocation(['-Sc', 'import os']).inlineCodeToken).toBe('-Sc');
    expect(parsePythonInvocation(['-OOc', 'print(1)']).inlineCodeToken).toBe('-OOc');
  });

  it('does not treat a "c" inside a -W/-X value as the code flag', () => {
    expect(parsePythonInvocation(['-Wignorec', 'app.py']).inlineCodeToken).toBeUndefined();
    expect(parsePythonInvocation(['-Xutf8', 'app.py']).inlineCodeToken).toBeUndefined();
  });

  it('skips a separate -W/-X value instead of reading it as the script', () => {
    expect(parsePythonInvocation(['-W', 'ignore', '-c', 'print(1)']).inlineCodeToken).toBe('-c');
    expect(parsePythonInvocation(['-X', 'utf8', '-m', 'pytest']).moduleToken).toBe('-m');
  });

  it('reports module mode for attached and separate -m', () => {
    expect(parsePythonInvocation(['-m', 'pytest']).moduleToken).toBe('-m');
    expect(parsePythonInvocation(['-mhttp.server']).moduleToken).toBe('-mhttp.server');
  });

  it('stops at the script path', () => {
    expect(parsePythonInvocation(['script.py', '-c', 'print(1)'])).toEqual({});
  });
});

describe('findJsInlineCodeToken', () => {
  it('finds -e/--eval and -p/--print forms', () => {
    expect(findJsInlineCodeToken(['-e', '1'])).toBe('-e');
    expect(findJsInlineCodeToken(['-e1'])).toBe('-e1');
    expect(findJsInlineCodeToken(['--eval=1'])).toBe('--eval=1');
    expect(findJsInlineCodeToken(['--print', '1'])).toBe('--print');
  });

  it('ignores ordinary flags and arguments', () => {
    expect(findJsInlineCodeToken(['--version'])).toBeNull();
    expect(findJsInlineCodeToken(['run', 'build'])).toBeNull();
    expect(findJsInlineCodeToken(['--', '-e'])).toBeNull();
  });
});

describe('CommandPolicyEngine — positional paths containing "=" (#51)', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks a positional path whose directory name contains "="', () => {
    const escaping = [
      'python /tmp/x=1/evil.py',
      'pytest ../../outside=1/test_a.py',
      'python ../../x=1/evil.py',
      'python out=../../etc/passwd',
      'pytest -- ../../outside=1/test_a.py',
    ];

    for (const cmd of escaping) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Workspace escape attempt');
    }
  });

  it('still allows "=" inside paths that resolve within the workspace', () => {
    const allowed = [
      'python src/x=1/gen.py',
      'python out=src/gen.py',
      'pytest tests/a=1/test_b.py',
    ];

    for (const cmd of allowed) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be allowed: ${result.reason}`).toBe(true);
    }
  });
});

describe('CommandPolicyEngine — inline code flags (#50)', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks attached and clustered python -c forms', () => {
    const escaping = [
      'python -c "print(1)"',
      'python -cprint(1)',
      'python -Ic "print(1)"',
      'python -Sc "import os"',
      'python -OOc "print(1)"',
      'python3 -cprint\\(1\\)',
      'python3 -X utf8 -cprint(1)',
      'python3 -Wignore -cprint(1)',
      'python3 -W ignore -c print(1)',
    ];

    for (const cmd of escaping) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Inline code execution flag');
    }
  });

  it('does not flag a "c" that is part of a -W/-X value', () => {
    expect(engine.validateCommand('python -Wignorec src/app.py').allowed).toBe(true);
    expect(engine.validateCommand('python -Xutf8 -m pytest').allowed).toBe(true);
  });

  it('blocks bun inline evaluation, including attached and --print forms', () => {
    const escaping = ['bun -e "1"', 'bun -e1', 'bun --eval=1', 'bun --print "1"', 'bunx -e 1'];

    for (const cmd of escaping) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Inline code evaluation flag');
    }
  });

  it('reports module mode for an attached -m', () => {
    const result = engine.validateCommand('python -mhttp.server');
    expect(result.allowed).toBe(true);
    expect(result.risk).toBe('medium');
    expect(result.riskReasons?.join(' ')).toContain('-m <module>');
  });
});

describe('CommandPolicyEngine — traversal in attached option values', () => {
  let engine: CommandPolicyEngine;
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
    engine = new CommandPolicyEngine(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks traversal hidden behind a leading dash', () => {
    const escaping = [
      'tsc -p../../etc/tsconfig.json',
      'tsc -p../../outside/tsconfig.json',
      'python -W../../etc/passwd',
    ];

    for (const cmd of escaping) {
      const result = engine.validateCommand(cmd);
      expect(result.allowed, `Expected "${cmd}" to be blocked`).toBe(false);
      expect(result.risk).toBe('high');
      expect(result.reason).toContain('Workspace escape attempt');
    }
  });

  it('allows attached option values that resolve within the workspace', () => {
    expect(engine.validateCommand('tsc -p./tsconfig.json').allowed).toBe(true);
    expect(engine.validateCommand('tsc --project=./tsconfig.json').allowed).toBe(true);
    expect(engine.validateCommand('npm test ./src/index.ts').allowed).toBe(true);
  });
});
