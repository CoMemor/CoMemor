// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

export type BridgeEndpoint = 'stats' | 'records' | 'approvals' | 'health';

export interface EndpointStatusMap {
  statsOk: boolean;
  recordsOk: boolean;
  approvalsOk: boolean;
  healthOk: boolean;
}

export interface LoadAllSummary {
  reachable: boolean;
  failedEndpoints: BridgeEndpoint[];
  errorTitle: string | null;
  errorDescription: string | null;
}

export interface RefreshCycleResult {
  skipped: boolean;
  summary: LoadAllSummary | null;
}

/**
 * Separates bridge reachability from partial endpoint failures so a single
 * non-critical endpoint error never masquerades as total bridge unavailability.
 */
export function evaluateLoadAllResult(status: EndpointStatusMap): LoadAllSummary {
  const failedEndpoints: BridgeEndpoint[] = [];
  if (!status.statsOk) failedEndpoints.push('stats');
  if (!status.recordsOk) failedEndpoints.push('records');
  if (!status.approvalsOk) failedEndpoints.push('approvals');
  if (!status.healthOk) failedEndpoints.push('health');

  // Preserve tolerant reachability: the bridge is reachable if any core endpoint responded.
  const reachable = status.statsOk || status.recordsOk || status.healthOk;

  if (!reachable) {
    return {
      reachable: false,
      failedEndpoints,
      errorTitle: 'Connection problem',
      errorDescription:
        'Could not reach the local bridge server. Start the dashboard with the CoMemor CLI, then retry.',
    };
  }

  if (failedEndpoints.length > 0) {
    return {
      reachable: true,
      failedEndpoints,
      errorTitle: 'Partial refresh failure',
      errorDescription: `Connected to the bridge, but failed to refresh: ${failedEndpoints.join(', ')}.`,
    };
  }

  return {
    reachable: true,
    failedEndpoints: [],
    errorTitle: null,
    errorDescription: null,
  };
}

/**
 * Coordinates a dashboard refresh cycle with overlap protection, active-screen
 * signal propagation, SSE reconnection, and optional minimum feedback delay.
 */
export async function executeRefreshCycle(options: {
  inFlightRef: { current: boolean };
  isStreaming: boolean;
  minFeedbackMs?: number;
  loadAll: () => Promise<LoadAllSummary>;
  onStart?: () => void;
  onTriggerScreenRefresh: () => void;
  onReconnectStream: () => void;
  onFinish?: () => void;
}): Promise<RefreshCycleResult> {
  if (options.inFlightRef.current) {
    return { skipped: true, summary: null };
  }

  options.inFlightRef.current = true;
  options.onStart?.();
  options.onTriggerScreenRefresh();
  if (!options.isStreaming) {
    options.onReconnectStream();
  }

  try {
    const minDelay = options.minFeedbackMs ?? 0;
    const summaryPromise = options.loadAll();
    const summary =
      minDelay > 0
        ? (
            await Promise.all([
              summaryPromise,
              new Promise<void>((resolve) => {
                globalThis.setTimeout(resolve, minDelay);
              }),
            ])
          )[0]
        : await summaryPromise;
    return { skipped: false, summary };
  } finally {
    options.inFlightRef.current = false;
    options.onFinish?.();
  }
}

/**
 * Returns true only when `refreshSignal` has advanced past `lastHandledSignal`.
 */
export function shouldTriggerScreenRefresh(
  refreshSignal: number | undefined,
  lastHandledSignal: { current: number },
): boolean {
  if (refreshSignal === undefined || refreshSignal <= 0) {
    return false;
  }
  if (refreshSignal === lastHandledSignal.current) {
    return false;
  }
  lastHandledSignal.current = refreshSignal;
  return true;
}
