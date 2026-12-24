// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Default memory directory resolution and legacy migration helper.
 *
 * Canonical directory: `.comemor`
 * Legacy directory (pre-1.2.0): `.agent-memory`
 *
 * Behavior when `AGENT_MEMORY_DIR` / `--dir` is NOT explicitly set:
 * - If `.comemor` already exists, use it (and warn if legacy `.agent-memory` also exists;
 *   never silently merge, overwrite, or delete either directory).
 * - If only `.agent-memory` exists:
 *   - When `migrate: true` and `.agent-memory` is a real directory (not a symlink),
 *     attempt an atomic `fs.renameSync` to `.comemor`.
 *   - If renaming fails (e.g. open file handles on Windows, read-only FS, EXDEV),
 *     DO NOT create an empty `.comemor` directory — fall back to `.agent-memory`
 *     and emit a warning so existing history stays intact.
 *   - When `migrate: false` (read-only / dry validation callers), return `.agent-memory`
 *     without modifying the filesystem.
 * - If neither exists, return `.comemor`.
 */

import fs from 'node:fs';
import path from 'node:path';

export const MEMORY_DIR_NAME = '.comemor';
export const LEGACY_MEMORY_DIR_NAME = '.agent-memory';

export interface ResolveMemoryDirOptions {
  /** When true, rename legacy `.agent-memory` to `.comemor` if safe to do so. */
  migrate?: boolean;
  /** Optional warning/notice sink (e.g. stderr writer). */
  warn?: (message: string) => void;
}

export interface ResolvedMemoryDir {
  memoryDir: string;
  migrated: boolean;
  usedLegacyFallback: boolean;
}

export function resolveDefaultMemoryDir(
  workspaceRoot: string,
  options: ResolveMemoryDirOptions = {},
): ResolvedMemoryDir {
  const root = path.resolve(workspaceRoot);
  const targetDir = path.join(root, MEMORY_DIR_NAME);
  const legacyDir = path.join(root, LEGACY_MEMORY_DIR_NAME);
  const migrate = options.migrate ?? false;
  const warn = options.warn;

  const targetExists = fs.existsSync(targetDir);
  const legacyExists = fs.existsSync(legacyDir);

  if (targetExists) {
    if (legacyExists && warn) {
      warn(
        `Both ${MEMORY_DIR_NAME} and legacy ${LEGACY_MEMORY_DIR_NAME} exist in ${root}. ` +
          `Using ${MEMORY_DIR_NAME}; leaving ${LEGACY_MEMORY_DIR_NAME} untouched so no data is lost.`,
      );
    }
    return { memoryDir: targetDir, migrated: false, usedLegacyFallback: false };
  }

  if (legacyExists) {
    if (!migrate) {
      return { memoryDir: legacyDir, migrated: false, usedLegacyFallback: true };
    }

    try {
      const lstat = fs.lstatSync(legacyDir);
      if (lstat.isSymbolicLink() || !lstat.isDirectory()) {
        warn?.(
          `Legacy ${LEGACY_MEMORY_DIR_NAME} at ${legacyDir} is not a regular directory; ` +
            `using it in place without renaming.`,
        );
        return { memoryDir: legacyDir, migrated: false, usedLegacyFallback: true };
      }

      fs.renameSync(legacyDir, targetDir);
      warn?.(`Migrated legacy memory directory from ${legacyDir} to ${targetDir}.`);
      return { memoryDir: targetDir, migrated: true, usedLegacyFallback: false };
    } catch (err: unknown) {
      // Another process may have completed the rename between our existence check and renameSync.
      if (fs.existsSync(targetDir)) {
        return { memoryDir: targetDir, migrated: false, usedLegacyFallback: false };
      }
      const detail = err instanceof Error ? err.message : String(err);
      warn?.(
        `Could not rename legacy ${LEGACY_MEMORY_DIR_NAME} to ${MEMORY_DIR_NAME} (${detail}). ` +
          `Continuing with ${legacyDir} so existing memory is preserved; close other CoMemor/dashboard ` +
          `processes and restart (or rename manually) to complete migration.`,
      );
      return { memoryDir: legacyDir, migrated: false, usedLegacyFallback: true };
    }
  }

  return { memoryDir: targetDir, migrated: false, usedLegacyFallback: false };
}
