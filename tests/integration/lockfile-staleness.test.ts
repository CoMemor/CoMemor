// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Regression tests: lockfile-hash consistency between record-time capture
 * (environment.ts) and staleness evaluation (staleness.ts).
 *
 * Bug covered: the two modules previously produced different hash formats
 * (raw hex vs `sha256:`-prefixed) and covered different lockfile sets, so
 * every record created in a workspace containing a lockfile was permanently
 * flagged stale with a false "lockfile changed" reason, and lockfiles known
 * only to the environment snapshot (npm-shrinkwrap.json, Pipfile.lock) were
 * falsely reported as deleted.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { MemoryService } from '../../src/core/memoryService.js';
import { checkRecordStaleness, getLockfileHashes } from '../../src/core/staleness.js';
import { getLockfileHashes as getEnvLockfileHashes } from '../../src/core/environment.js';
import { CURRENT_NORMALIZER_VERSION } from '../../src/core/normalize.js';
import type { MemoryRecord } from '../../src/types.js';

const RAW_ERROR = `
  Error: Cannot find module '@modelcontextprotocol/sdk'
  at Function.Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)
`;

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

describe('Lockfile staleness consistency', () => {
  let tmpDir: string;
  let memoryDir: string;
  let service: MemoryService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comemor-lockfile-stale-'));
    memoryDir = path.join(tmpDir, '.agent-memory');
    fs.mkdirSync(memoryDir, { recursive: true });
    service = new MemoryService({
      memoryDir,
      repositoryId: 'lockfile-staleness-test',
      workspaceRoot: tmpDir,
    });
  });

  afterEach(() => {
    service.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function recordAndLoad(): Promise<MemoryRecord> {
    const result = await service.recordFailure({
      command: 'npm test',
      exitCode: 1,
      output: RAW_ERROR,
      fixCommands: ['npm install @modelcontextprotocol/sdk'],
      explanation: 'Missing dependency in package.json',
      risk: 'low',
    });
    const record = service.getRecordById(result.id);
    if (!record) throw new Error(`Record ${result.id} not found after recordFailure`);
    return record;
  }

  it('does not flag a fresh record as stale when the lockfile is unchanged', async () => {
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '{"lockfileVersion":3}', 'utf8');
    const record = await recordAndLoad();

    const staleness = checkRecordStaleness(record, tmpDir, CURRENT_NORMALIZER_VERSION, new Date());

    expect(staleness.isStale).toBe(false);
    expect(staleness.staleReasons).toEqual([]);
  });

  it('does not flag isStale on the exact find_fix match for an unchanged lockfile', async () => {
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '{"lockfileVersion":3}', 'utf8');
    await recordAndLoad();

    const findResult = await service.findFix({ command: 'npm test', output: RAW_ERROR });
    expect(findResult.matches.length).toBe(1);
    const match = findResult.matches[0];
    if (!match) throw new Error('Expected an exact match');
    expect(match.isStale).toBe(false);
    expect(match.staleReasons).toEqual([]);
  });

  it('still detects real lockfile drift after the fix', async () => {
    const lockPath = path.join(tmpDir, 'package-lock.json');
    fs.writeFileSync(lockPath, '{"lockfileVersion":3}', 'utf8');
    const record = await recordAndLoad();

    fs.writeFileSync(lockPath, '{"lockfileVersion":3,"updated":true}', 'utf8');

    const staleness = checkRecordStaleness(record, tmpDir, CURRENT_NORMALIZER_VERSION, new Date());
    expect(staleness.isStale).toBe(true);
    expect(staleness.staleReasons).toContain(
      'Lockfile package-lock.json has changed since record was created',
    );
  });

  it('still detects a deleted lockfile', async () => {
    const lockPath = path.join(tmpDir, 'yarn.lock');
    fs.writeFileSync(lockPath, '# yarn lockfile v1', 'utf8');
    const record = await recordAndLoad();

    fs.unlinkSync(lockPath);

    const staleness = checkRecordStaleness(record, tmpDir, CURRENT_NORMALIZER_VERSION, new Date());
    expect(staleness.isStale).toBe(true);
    expect(staleness.staleReasons).toContain('Lockfile yarn.lock no longer exists in workspace');
  });

  it('does not report npm-shrinkwrap.json or Pipfile.lock as missing when present', async () => {
    fs.writeFileSync(path.join(tmpDir, 'npm-shrinkwrap.json'), '{"lockfileVersion":3}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'Pipfile.lock'), '{"default":{}}', 'utf8');
    const record = await recordAndLoad();

    // Sanity: the record-time snapshot must have captured both files.
    expect(record.environment.lockfileHashes['npm-shrinkwrap.json']).toBeDefined();
    expect(record.environment.lockfileHashes['Pipfile.lock']).toBeDefined();

    const staleness = checkRecordStaleness(record, tmpDir, CURRENT_NORMALIZER_VERSION, new Date());
    expect(staleness.isStale).toBe(false);
    expect(staleness.staleReasons.filter((r) => r.includes('no longer exists'))).toEqual([]);
  });

  it('treats sha256:-prefixed stored hashes as equivalent to raw hex digests', async () => {
    const content = '{"lockfileVersion":3}';
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), content, 'utf8');
    const record = await recordAndLoad();

    // Simulate a record whose stored hash carries an explicit algorithm prefix.
    const legacyStyle: MemoryRecord = {
      ...record,
      environment: {
        ...record.environment,
        lockfileHashes: {
          'package-lock.json': `sha256:${sha256Hex(content)}`,
        },
      },
    };

    const staleness = checkRecordStaleness(
      legacyStyle,
      tmpDir,
      CURRENT_NORMALIZER_VERSION,
      new Date(),
    );
    expect(staleness.isStale).toBe(false);
  });

  it('environment and staleness lockfile hash producers return identical results', () => {
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '{"a":1}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'deno.lock'), '{"b":2}', 'utf8');

    const fromEnvironment = getEnvLockfileHashes(tmpDir);
    const fromStaleness = getLockfileHashes(tmpDir);
    expect(fromStaleness).toEqual(fromEnvironment);
    for (const value of Object.values(fromStaleness)) {
      expect(value).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
