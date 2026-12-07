import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryService } from '../../src/core/memoryService.js';
import { CURRENT_NORMALIZER_VERSION } from '../../src/core/normalize.js';
import { checkRecordStaleness, getLockfileHashes } from '../../src/core/staleness.js';
import type { MemoryRecord } from '../../src/types.js';
import { BridgeStorage, escapeLike } from '../../dashboard/bridge/src/db.js';


interface DetailShape {
  isStale?: boolean;
  staleReasons?: string[];
  staleness?: {
    isStale?: boolean;
    staleReasons?: string[];
  };
}

describe('escapeLike', () => {
  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });
});

describe('BridgeStorage: search and live staleness', () => {
  let tmpDir: string;
  let memoryDir: string;
  let npmId: string;
  let gitId: string;

  const lockfilePath = (): string => path.join(tmpDir, 'package-lock.json');

  const dbPath = (): string => path.join(memoryDir, 'index.db');

  /** Back-dates a record so it exceeds the 90-day TTL. */
  const makeOld = (id: string): void => {
    const db = new DatabaseSync(dbPath());

    try {
      db.prepare("UPDATE records SET data = json_set(data, '$.createdAt', ?) WHERE id = ?").run(
        '2020-01-01T00:00:00.000Z',
        id,
      );
    } finally {
      db.close();
    }
  };

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-records-'));

    memoryDir = path.join(tmpDir, '.agent-memory');

    fs.mkdirSync(memoryDir, { recursive: true });

    fs.writeFileSync(lockfilePath(), '{"lockfileVersion":3,"rev":1}');

    const service = new MemoryService({
      memoryDir,
      repositoryId: 'bridge-test',
    });

    const a = await service.recordFailure({
      command: 'npm test',
      exitCode: 1,
      output: 'Error: Cannot find module zod',
      fixCommands: ['npm install zod'],
      explanation: 'Missing dependency',
      risk: 'low',
      tags: [],
    });

    const b = await service.recordFailure({
      command: 'git push',
      exitCode: 1,
      output: 'Permission denied (publickey)',
      fixCommands: ['ssh-add'],
      explanation: 'Key not loaded',
      risk: 'low',
      tags: [],
    });

    service.close();

    npmId = a.id;
    gitId = b.id;
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('treats % in the search text literally instead of as a wildcard', () => {
    const storage = new BridgeStorage(memoryDir);

    try {
      expect(storage.getRecords({ query: '%' })).toHaveLength(0);
      expect(storage.getRecords({ query: 'zod' })).toHaveLength(1);
    } finally {
      storage.close?.();
    }
  });

  it('reports fresh records as not stale, with no reasons', () => {
    const db = new DatabaseSync(dbPath(), { readOnly: true });

    try {
      const records = db.prepare('SELECT id, data FROM records').all() as {
        id: string;
        data: string;
      }[];

      console.error(
        'LOCKFILE HASH COMPARISON:',
        JSON.stringify(
          {
            workspaceRoot: tmpDir,
            currentHashes: getLockfileHashes(tmpDir),
            records: records.map((r) => {
              const record = JSON.parse(r.data) as MemoryRecord;

              return {
                id: r.id,
                recordedHashes: record.environment.lockfileHashes,
              };
            }),
          },
          null,
          2,
        ),
      );
    } finally {
      db.close();
    }

    const rows = new BridgeStorage(memoryDir).getRecords({});

    expect(rows).toHaveLength(2);

    for (const r of rows) {
      expect(r.isStale).toBe(false);
      expect(r.staleReasons).toEqual([]);
    }
  });

  it('flags a record that exceeds the TTL, with the reason', () => {
    makeOld(npmId);

    const rows = new BridgeStorage(memoryDir).getRecords({});

    const old = rows.find((r) => r.id === npmId);
    const fresh = rows.find((r) => r.id === gitId);

    expect(old?.isStale).toBe(true);
    expect(old?.staleReasons.join(' ')).toContain('90-day');
    expect(fresh?.isStale).toBe(false);
  });

  it('flags records when a lockfile changes after they were recorded', () => {
    fs.writeFileSync(lockfilePath(), '{"lockfileVersion":3,"rev":2}');

    const rows = new BridgeStorage(memoryDir).getRecords({});

    expect(rows.every((r) => r.isStale)).toBe(true);
    expect(rows[0]?.staleReasons.join(' ')).toContain('package-lock.json');
  });

  it('gives exactly the same answer as the core checkRecordStaleness()', () => {
    makeOld(npmId);
    fs.writeFileSync(lockfilePath(), 'changed');

    const storage = new BridgeStorage(memoryDir);
    const db = new DatabaseSync(dbPath(), { readOnly: true });

    try {
      for (const row of storage.getRecords({})) {
        const raw = db.prepare('SELECT data FROM records WHERE id = ?').get(row.id) as {
          data: string;
        };

        const expected = checkRecordStaleness(
          JSON.parse(raw.data) as MemoryRecord,
          tmpDir,
          CURRENT_NORMALIZER_VERSION,
        );

        expect({
          isStale: row.isStale,
          reasons: row.staleReasons,
        }).toEqual({
          isStale: expected.isStale,
          reasons: expected.staleReasons,
        });
      }
    } finally {
      db.close();
    }
  });

  it('filters by staleness and applies paging after the filter', () => {
    makeOld(npmId);

    const storage = new BridgeStorage(memoryDir);

    expect(storage.getRecords({ isStale: true }).map((r) => r.id)).toEqual([npmId]);

    expect(storage.getRecords({ isStale: false }).map((r) => r.id)).toEqual([gitId]);

    expect(
      storage.getRecords({
        isStale: false,
        limit: 1,
        offset: 1,
      }),
    ).toEqual([]);
  });

  it('returns the same stale reasons from the detail lookup as from the list', () => {
    makeOld(npmId);

    const storage = new BridgeStorage(memoryDir);

    const listed = storage.getRecords({}).find((r) => r.id === npmId);

    const detail = storage.getRecordById(npmId) as unknown as DetailShape;

    expect(detail.isStale).toBe(true);
    expect(detail.staleReasons).toEqual(listed?.staleReasons);
    expect(detail.staleness?.staleReasons).toEqual(listed?.staleReasons);
  });

  it('counts stale records in stats using the same evaluation', () => {
    makeOld(npmId);

    expect(new BridgeStorage(memoryDir).getStats().staleCount).toBe(1);
  });
});
