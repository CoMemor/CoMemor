import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryService } from '../../src/core/memoryService.js';
import { BridgeStorage, escapeLike } from '../../dashboard/bridge/src/db.js';

describe('escapeLike', () => {
  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('BridgeStorage.getRecords staleness and search', () => {
  let tmpDir: string;
  let memoryDir: string;
  let staleId: string;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-records-'));
    memoryDir = path.join(tmpDir, '.agent-memory');
    fs.mkdirSync(memoryDir, { recursive: true });
    const service = new MemoryService({ memoryDir, repositoryId: 'bridge-test' });
    const a = await service.recordFailure({
      command: 'npm test',
      exitCode: 1,
      output: 'Error: Cannot find module zod',
      fixCommands: ['npm install zod'],
      explanation: 'Missing dependency',
      risk: 'low',
      tags: [],
    });
    await service.recordFailure({
      command: 'git push',
      exitCode: 1,
      output: 'Permission denied (publickey)',
      fixCommands: ['ssh-add'],
      explanation: 'Key not loaded',
      risk: 'low',
      tags: [],
    });
    service.close();
    staleId = a.id;
    const db = new DatabaseSync(path.join(memoryDir, 'index.db'));
    db.prepare(
      `UPDATE records SET data = json_set(data, '$.staleness', json('{"isStale":true}')) WHERE id = ?`,
    ).run(staleId);
    db.close();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports isStale for each record', () => {
    const rows = new BridgeStorage(memoryDir).getRecords({});
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === staleId)?.isStale).toBe(true);
    expect(rows.filter((r) => r.id !== staleId).every((r) => r.isStale === false)).toBe(true);
  });

  it('filters stale and fresh records', () => {
    const storage = new BridgeStorage(memoryDir);
    expect(storage.getRecords({ isStale: true }).map((r) => r.id)).toEqual([staleId]);
    expect(storage.getRecords({ isStale: false }).some((r) => r.id === staleId)).toBe(false);
  });

  it('treats % in the search text literally instead of as a wildcard', () => {
    const storage = new BridgeStorage(memoryDir);
    expect(storage.getRecords({ query: '%' })).toHaveLength(0);
    expect(storage.getRecords({ query: 'zod' })).toHaveLength(1);
  });
});
