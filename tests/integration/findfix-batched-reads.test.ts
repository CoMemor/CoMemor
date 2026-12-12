// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Regression tests: find_fix must not re-read the verification event log or
 * re-hash workspace lockfiles once per candidate.
 *
 * Previously every exact/fuzzy candidate triggered
 * VerificationEventStore.getSummary() (a full readAllSync of
 * verification-events.jsonl) and checkRecordStaleness() -> getLockfileHashes()
 * (up to a dozen lockfile reads + SHA-256 passes), making retrieval cost grow
 * linearly with the candidate count.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MemoryService } from '../../src/core/memoryService.js';
import { VerificationEventStore } from '../../src/storage/verificationEvents.js';

const BASE_ERROR = `
  Error: Cannot find module '@modelcontextprotocol/sdk'
  at Function.Module._resolveFilename (node:internal/modules/cjs/loader:1225:15)
`;

function variantError(suffix: string): string {
  return `${BASE_ERROR}\n  at loadDependentModule ${suffix}`;
}

describe('find_fix batched per-query I/O', () => {
  let tmpDir: string;
  let memoryDir: string;
  let service: MemoryService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comemor-findfix-io-'));
    memoryDir = path.join(tmpDir, '.agent-memory');
    fs.mkdirSync(memoryDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'package-lock.json'), '{"lockfileVersion":3}', 'utf8');
    service = new MemoryService({
      memoryDir,
      repositoryId: 'findfix-io-test',
      workspaceRoot: tmpDir,
    });
  });

  afterEach(() => {
    service.close();
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function seedCandidates(count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const result = await service.recordFailure({
        command: 'npm test',
        exitCode: 1,
        output: variantError(`variant-${String(i)}.js`),
        fixCommands: [`npm install fix-${String(i)}`],
        explanation: `Missing dependency variant ${String(i)}`,
        risk: 'low',
      });
      ids.push(result.id);
    }
    return ids;
  }

  it('reads the verification event log exactly once per find_fix call', async () => {
    await seedCandidates(4);
    const readSpy = vi.spyOn(VerificationEventStore.prototype, 'readAllSync');

    const result = await service.findFix({
      command: 'npm test',
      output: variantError('variant-0.js'),
      threshold: 0.5,
      limit: 10,
    });

    expect(result.matches.length).toBeGreaterThan(1);
    expect(readSpy).toHaveBeenCalledTimes(1);
  });

  it('stats workspace lockfiles at most once per find_fix call', async () => {
    await seedCandidates(4);
    // getLockfileHashes probes every known lockfile path with existsSync before
    // reading it; counting probes of package-lock.json measures how many times
    // the workspace lockfile set was re-evaluated during the query.
    let lockfileStatChecks = 0;
    const realExistsSync = fs.existsSync;
    vi.spyOn(fs, 'existsSync').mockImplementation((p: fs.PathLike) => {
      if (typeof p === 'string' && p.endsWith('package-lock.json')) {
        lockfileStatChecks++;
      }
      return realExistsSync(p);
    });

    const result = await service.findFix({
      command: 'npm test',
      output: variantError('variant-0.js'),
      threshold: 0.5,
      limit: 10,
    });

    expect(result.matches.length).toBeGreaterThan(1);
    expect(lockfileStatChecks).toBe(1);
  });

  it('returns identical per-match verification summaries and staleness as per-record lookups', async () => {
    const ids = await seedCandidates(3);

    // Record verification outcomes: record 0 passes twice, record 1 fails once.
    const outcomes: { recordId: string; outcome: 'passed' | 'failed' }[] = [
      { recordId: ids[0]!, outcome: 'passed' },
      { recordId: ids[0]!, outcome: 'passed' },
      { recordId: ids[1]!, outcome: 'failed' },
    ];
    for (const [i, o] of outcomes.entries()) {
      await service.recordVerificationOutcome({
        recordId: o.recordId,
        attemptId: `attempt-${String(i)}`,
        outcome: o.outcome,
        method: 'host_reported',
      });
    }

    const result = await service.findFix({
      command: 'npm test',
      output: variantError('brand-new-variant.js'),
      threshold: 0.5,
      limit: 10,
    });
    expect(result.matches.length).toBeGreaterThanOrEqual(3);

    const independentStore = new VerificationEventStore(
      path.join(memoryDir, 'verification-events.jsonl'),
    );
    for (const match of result.matches) {
      const expected = independentStore.getSummary(match.id, 'findfix-io-test');
      expect(match.verificationSummary).toEqual(expected);
      expect(match.verificationStatus).toBe(expected?.latestOutcome ?? 'unknown');
    }

    // The record with two passes should carry a Wilson lower bound > 0.
    const passedMatch = result.matches.find((m) => m.id === ids[0]);
    expect(passedMatch?.verificationSummary?.successCount).toBe(2);
    expect(passedMatch?.wilsonLowerBound).not.toBeNull();
  });
});
