// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FullMemoryRecord } from '../types.js';
import { shouldTriggerScreenRefresh } from '../lib/refresh.js';

/**
 * Shared "open a record in the detail drawer" behaviour used by Records, Diagnostics and Security.
 * Fetching stays in App (GET /api/records/:id); this hook only owns the UI state around it.
 */
export function useRecordInspector(
  onFetchDetail: (id: string) => Promise<FullMemoryRecord | null>,
  refreshSignal?: number,
) {
  const [record, setRecord] = useState<FullMemoryRecord | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchRef = useRef(onFetchDetail);
  const openIdRef = useRef<string | null>(null);
  const lastRefreshSignalRef = useRef(0);
  useEffect(() => {
    fetchRef.current = onFetchDetail;
  }, [onFetchDetail]);
  useEffect(() => {
    openIdRef.current = record?.id ?? null;
  }, [record]);

  const inspect = useCallback(async (id: string) => {
    setOpeningId(id);
    setError(null);
    try {
      const full = await fetchRef.current(id);
      if (full) setRecord(full);
      else
        setError(`Could not load record ${id}. Check that the bridge is running, then try again.`);
    } finally {
      setOpeningId(null);
    }
  }, []);

  useEffect(() => {
    if (shouldTriggerScreenRefresh(refreshSignal, lastRefreshSignalRef) && openIdRef.current) {
      void inspect(openIdRef.current);
    }
  }, [refreshSignal, inspect]);

  const close = useCallback(() => setRecord(null), []);
  const clearError = useCallback(() => setError(null), []);

  return { record, openingId, error, inspect, close, clearError };
}
