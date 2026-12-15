// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  evaluateLoadAllResult,
  executeRefreshCycle,
  shouldTriggerScreenRefresh,
} from '../../dashboard/frontend/src/lib/refresh.js';

const FRONTEND_SRC = path.resolve('dashboard/frontend/src');

describe('dashboard refresh behavior', () => {
  it('treats refresh as reachable with specific partial-failure notice when one non-critical endpoint fails', async () => {
    const inFlightRef = { current: false };
    let refreshSignal = 0;
    const onReconnectStream = vi.fn();

    const result = await executeRefreshCycle({
      inFlightRef,
      isStreaming: true,
      loadAll: () =>
        Promise.resolve(
          evaluateLoadAllResult({
            statsOk: true,
            recordsOk: true,
            approvalsOk: false,
            healthOk: true,
          }),
        ),
      onTriggerScreenRefresh: () => {
        refreshSignal += 1;
      },
      onReconnectStream,
    });

    expect(result.skipped).toBe(false);
    expect(result.summary).toEqual({
      reachable: true,
      failedEndpoints: ['approvals'],
      errorTitle: 'Partial refresh failure',
      errorDescription: 'Connected to the bridge, but failed to refresh: approvals.',
    });
    expect(refreshSignal).toBe(1);
    expect(onReconnectStream).toHaveBeenCalledTimes(1);
    expect(inFlightRef.current).toBe(false);
  });

  it('reports bridge unreachable only when all core endpoints fail', async () => {
    const inFlightRef = { current: false };
    const onReconnectStream = vi.fn();

    const result = await executeRefreshCycle({
      inFlightRef,
      isStreaming: false,
      loadAll: () =>
        Promise.resolve(
          evaluateLoadAllResult({
            statsOk: false,
            recordsOk: false,
            approvalsOk: false,
            healthOk: false,
          }),
        ),
      onTriggerScreenRefresh: vi.fn(),
      onReconnectStream,
    });

    expect(result.skipped).toBe(false);
    expect(result.summary?.reachable).toBe(false);
    expect(result.summary?.failedEndpoints).toEqual(['stats', 'records', 'approvals', 'health']);
    expect(result.summary?.errorTitle).toBe('Connection problem');
    expect(result.summary?.errorDescription).toContain('Could not reach the local bridge server');
    expect(onReconnectStream).toHaveBeenCalledTimes(1);
  });

  it('clears errors completely when all endpoints succeed', () => {
    const summary = evaluateLoadAllResult({
      statsOk: true,
      recordsOk: true,
      approvalsOk: true,
      healthOk: true,
    });

    expect(summary).toEqual({
      reachable: true,
      failedEndpoints: [],
      errorTitle: null,
      errorDescription: null,
    });
  });

  it('propagates refreshSignal to Explainability, Security Audit, and Benchmark screens once per increment', () => {
    const explainHandled = { current: 0 };
    const securityHandled = { current: 0 };
    const benchmarkHandled = { current: 0 };

    // Initial mount (signal = 0) must not double-trigger
    expect(shouldTriggerScreenRefresh(0, explainHandled)).toBe(false);
    expect(shouldTriggerScreenRefresh(0, securityHandled)).toBe(false);
    expect(shouldTriggerScreenRefresh(0, benchmarkHandled)).toBe(false);

    // Refresh #1 advances each screen once
    expect(shouldTriggerScreenRefresh(1, explainHandled)).toBe(true);
    expect(shouldTriggerScreenRefresh(1, explainHandled)).toBe(false);
    expect(shouldTriggerScreenRefresh(1, securityHandled)).toBe(true);
    expect(shouldTriggerScreenRefresh(1, benchmarkHandled)).toBe(true);

    // Refresh #2 advances each screen again
    expect(shouldTriggerScreenRefresh(2, explainHandled)).toBe(true);
    expect(shouldTriggerScreenRefresh(2, securityHandled)).toBe(true);
    expect(shouldTriggerScreenRefresh(2, benchmarkHandled)).toBe(true);

    const appSource = fs.readFileSync(path.join(FRONTEND_SRC, 'App.tsx'), 'utf8');
    expect(appSource).toContain('<ExplainabilityScreen');
    expect(appSource).toContain('<SecurityAuditScreen');
    expect(appSource).toContain('<BenchmarkScreen');
    expect(appSource.match(/refreshSignal=\{refreshSignal\}/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('preserves the active Explainability query when refresh triggers', async () => {
    const fetchExplainability = vi.fn().mockResolvedValue({
      query: 'TS2322',
      threshold: 0.65,
      candidates: [],
    });
    const lastSignal = { current: 0 };
    const activeQueryRef = { current: 'TS2322' };

    if (shouldTriggerScreenRefresh(1, lastSignal)) {
      await fetchExplainability(activeQueryRef.current || undefined);
    }

    expect(fetchExplainability).toHaveBeenCalledWith('TS2322');

    const explainSource = fs.readFileSync(
      path.join(FRONTEND_SRC, 'components/ExplainabilityScreen.tsx'),
      'utf8',
    );
    expect(explainSource).toContain(
      'shouldTriggerScreenRefresh(refreshSignal, lastRefreshSignalRef)',
    );
    expect(explainSource).toContain('void load(activeQueryRef.current)');
  });

  it('prevents overlapping refresh requests while a refresh cycle is in flight', async () => {
    const inFlightRef = { current: false };
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const loadAll = vi.fn(async () => {
      await firstGate;
      return evaluateLoadAllResult({
        statsOk: true,
        recordsOk: true,
        approvalsOk: true,
        healthOk: true,
      });
    });
    const onTriggerScreenRefresh = vi.fn();

    const firstPromise = executeRefreshCycle({
      inFlightRef,
      isStreaming: true,
      loadAll,
      onTriggerScreenRefresh,
      onReconnectStream: vi.fn(),
    });

    const overlapping = await executeRefreshCycle({
      inFlightRef,
      isStreaming: true,
      loadAll,
      onTriggerScreenRefresh,
      onReconnectStream: vi.fn(),
    });

    expect(overlapping).toEqual({ skipped: true, summary: null });
    expect(loadAll).toHaveBeenCalledTimes(1);
    expect(onTriggerScreenRefresh).toHaveBeenCalledTimes(1);

    releaseFirst();
    const firstResult = await firstPromise;
    expect(firstResult.skipped).toBe(false);
    expect(firstResult.summary?.reachable).toBe(true);
    expect(inFlightRef.current).toBe(false);

    // Subsequent refresh after completion executes normally
    const nextResult = await executeRefreshCycle({
      inFlightRef,
      isStreaming: true,
      loadAll,
      onTriggerScreenRefresh,
      onReconnectStream: vi.fn(),
    });
    expect(nextResult.skipped).toBe(false);
    expect(loadAll).toHaveBeenCalledTimes(2);
  });
});
