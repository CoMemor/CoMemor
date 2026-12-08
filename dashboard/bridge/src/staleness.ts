/**
 * Dashboard-side staleness evaluation.
 *
 * Deliberately delegates to the core engine's checkRecordStaleness(), so the dashboard
 * and find_fix can never disagree about whether a record is stale.
 */
import { checkRecordStaleness, getLockfileHashes } from '../../../src/core/staleness.js';
import { CURRENT_NORMALIZER_VERSION } from '../../../src/core/normalize.js';
import type { MemoryRecord } from '../../../src/types.js';

type CoreSummary = Parameters<typeof checkRecordStaleness>[4];

/** The only verification fields the core staleness check reads. */
export interface VerificationSignal {
  latestOutcome: 'passed' | 'failed' | null;
  wilsonLowerBound: number | null;
}

export interface StalenessResult {
  isStale: boolean;
  staleReasons: string[];
}

export interface StalenessContext {
  workspaceRoot: string;
  lockfileHashes: Record<string, string>;
  now: Date;
}

/** Build once per request so the lockfiles are hashed once, not once per record. */
export function createStalenessContext(
  workspaceRoot: string,
  now: Date = new Date(),
): StalenessContext {
  return { workspaceRoot, lockfileHashes: getLockfileHashes(workspaceRoot), now };
}


export function evaluateStaleness(
  rawRecordJson: string,
  ctx: StalenessContext,
  summary?: VerificationSignal | null,
  currentHashes: Record<string, string> = ctx.lockfileHashes,
): StalenessResult {
  try {
    const parsed: unknown = JSON.parse(rawRecordJson);

    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new TypeError('Expected a JSON object representing a memory record');
    }

    const record = parsed as MemoryRecord;

    return checkRecordStaleness(
      record,
      ctx.workspaceRoot,
      CURRENT_NORMALIZER_VERSION,
      ctx.now,
      summary as unknown as CoreSummary,
      currentHashes,
    );
  } catch (error: unknown) {
    const reason =
      error instanceof Error
        ? error.message
        : 'Unknown staleness evaluation error';

    return {
      isStale: true,
      staleReasons: [
        `Staleness evaluation failed: ${reason}`,
      ],
    };
  }
}

