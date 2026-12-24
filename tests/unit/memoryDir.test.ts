// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  resolveDefaultMemoryDir,
  MEMORY_DIR_NAME,
  LEGACY_MEMORY_DIR_NAME,
} from '../../src/core/memoryDir.js';
import { findMemoryDir } from '../../dashboard/bridge/src/index.js';

describe('Default memory directory (.comemor) and legacy .agent-memory migration', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comemor-memdir-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns .comemor when neither directory exists', () => {
    const res = resolveDefaultMemoryDir(tmpDir, { migrate: true });
    expect(res).toEqual({
      memoryDir: path.join(tmpDir, MEMORY_DIR_NAME),
      migrated: false,
      usedLegacyFallback: false,
    });
  });

  it('renames legacy .agent-memory to .comemor and preserves all contents when migrate=true', () => {
    const legacyDir = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    const targetDir = path.join(tmpDir, MEMORY_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'records.jsonl'), '{"id":"rec_1"}\n', 'utf8');

    const notices: string[] = [];
    const res = resolveDefaultMemoryDir(tmpDir, {
      migrate: true,
      warn: (m) => notices.push(m),
    });

    expect(res).toEqual({
      memoryDir: targetDir,
      migrated: true,
      usedLegacyFallback: false,
    });
    expect(fs.existsSync(legacyDir)).toBe(false);
    expect(fs.readFileSync(path.join(targetDir, 'records.jsonl'), 'utf8')).toBe('{"id":"rec_1"}\n');
    expect(notices.some((m) => m.includes('Migrated legacy memory directory'))).toBe(true);
  });

  it('uses legacy .agent-memory in place without renaming when migrate=false', () => {
    const legacyDir = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    const targetDir = path.join(tmpDir, MEMORY_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });

    const res = resolveDefaultMemoryDir(tmpDir, { migrate: false });
    expect(res).toEqual({
      memoryDir: legacyDir,
      migrated: false,
      usedLegacyFallback: true,
    });
    expect(fs.existsSync(legacyDir)).toBe(true);
    expect(fs.existsSync(targetDir)).toBe(false);
  });

  it('keeps .comemor and leaves legacy .agent-memory untouched when both exist', () => {
    const legacyDir = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    const targetDir = path.join(tmpDir, MEMORY_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'records.jsonl'), '{"id":"legacy"}\n', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'records.jsonl'), '{"id":"current"}\n', 'utf8');

    const notices: string[] = [];
    const res = resolveDefaultMemoryDir(tmpDir, {
      migrate: true,
      warn: (m) => notices.push(m),
    });

    expect(res).toEqual({
      memoryDir: targetDir,
      migrated: false,
      usedLegacyFallback: false,
    });
    expect(fs.readFileSync(path.join(legacyDir, 'records.jsonl'), 'utf8')).toBe(
      '{"id":"legacy"}\n',
    );
    expect(fs.readFileSync(path.join(targetDir, 'records.jsonl'), 'utf8')).toBe(
      '{"id":"current"}\n',
    );
    expect(notices.some((m) => m.includes('Both .comemor and legacy .agent-memory exist'))).toBe(
      true,
    );
  });

  it('does not rename a legacy symlink or regular file and falls back without creating .comemor', () => {
    const legacyFile = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    fs.writeFileSync(legacyFile, 'not-a-dir', 'utf8');

    const notices: string[] = [];
    const res = resolveDefaultMemoryDir(tmpDir, {
      migrate: true,
      warn: (m) => notices.push(m),
    });
    expect(res).toEqual({
      memoryDir: legacyFile,
      migrated: false,
      usedLegacyFallback: true,
    });
    expect(fs.existsSync(path.join(tmpDir, MEMORY_DIR_NAME))).toBe(false);
    expect(notices.some((m) => m.includes('not a regular directory'))).toBe(true);
  });

  it('falls back to legacy .agent-memory without creating .comemor when rename fails', () => {
    const legacyDir = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    const originalRename = fs.renameSync;
    fs.renameSync = () => {
      const err = new Error('EBUSY: resource busy or locked') as NodeJS.ErrnoException;
      err.code = 'EBUSY';
      throw err;
    };

    try {
      const notices: string[] = [];
      const res = resolveDefaultMemoryDir(tmpDir, {
        migrate: true,
        warn: (m) => notices.push(m),
      });
      expect(res).toEqual({
        memoryDir: legacyDir,
        migrated: false,
        usedLegacyFallback: true,
      });
      expect(fs.existsSync(path.join(tmpDir, MEMORY_DIR_NAME))).toBe(false);
      expect(notices.some((m) => m.includes('Could not rename legacy'))).toBe(true);
    } finally {
      fs.renameSync = originalRename;
    }
  });

  it('returns .comemor when another process completes the rename concurrently', () => {
    const legacyDir = path.join(tmpDir, LEGACY_MEMORY_DIR_NAME);
    const targetDir = path.join(tmpDir, MEMORY_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'records.jsonl'), '{"id":"rec_race"}\n', 'utf8');
    const originalRename = fs.renameSync;
    fs.renameSync = (from: fs.PathLike, to: fs.PathLike) => {
      originalRename(from, to);
      const err = new Error('ENOENT: no such file or directory') as NodeJS.ErrnoException;
      err.code = 'ENOENT';
      throw err;
    };

    try {
      const notices: string[] = [];
      const res = resolveDefaultMemoryDir(tmpDir, {
        migrate: true,
        warn: (m) => notices.push(m),
      });
      expect(res).toEqual({
        memoryDir: targetDir,
        migrated: false,
        usedLegacyFallback: false,
      });
      expect(fs.existsSync(legacyDir)).toBe(false);
      expect(fs.readFileSync(path.join(targetDir, 'records.jsonl'), 'utf8')).toBe(
        '{"id":"rec_race"}\n',
      );
      expect(notices).toHaveLength(0);
    } finally {
      fs.renameSync = originalRename;
    }
  });

  it('dashboard bridge findMemoryDir prefers .comemor and falls back read-only to .agent-memory', () => {
    const prevCwd = process.cwd();
    const prevEnv = process.env.AGENT_MEMORY_DIR;
    delete process.env.AGENT_MEMORY_DIR;
    process.chdir(tmpDir);
    try {
      const realTmpDir = fs.realpathSync(tmpDir);
      const legacyDir = path.join(realTmpDir, LEGACY_MEMORY_DIR_NAME);
      fs.mkdirSync(legacyDir, { recursive: true });
      expect(findMemoryDir()).toBe(legacyDir);
      expect(fs.existsSync(path.join(realTmpDir, MEMORY_DIR_NAME))).toBe(false);

      const targetDir = path.join(realTmpDir, MEMORY_DIR_NAME);
      fs.mkdirSync(targetDir, { recursive: true });
      expect(findMemoryDir()).toBe(targetDir);
    } finally {
      process.chdir(prevCwd);
      if (prevEnv !== undefined) process.env.AGENT_MEMORY_DIR = prevEnv;
    }
  });
});
