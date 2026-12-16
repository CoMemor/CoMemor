// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * A quoted secret assignment that spans more than one line (a certificate, a
 * wrapped token, a pasted multi-line value) was redacted only on its first
 * line: the quoted-value branch of the assignment rule excluded newlines, so
 * the rest of the value reached disk in clear text.
 */

import { describe, it, expect } from 'vitest';
import { redactSensitiveData } from '../../src/core/redact.js';

describe('redactSensitiveData — multi-line quoted secrets', () => {
  it('redacts every line of a double-quoted multi-line value', () => {
    const text = 'export DB_PASSWORD="first-line-secret\nsecond-line-secret"';
    const redacted = redactSensitiveData(text);
    expect(redacted).toContain('[REDACTED_ENV_SECRET]');
    expect(redacted).not.toContain('first-line-secret');
    expect(redacted).not.toContain('second-line-secret');
  });

  it('redacts every line of a single-quoted multi-line value', () => {
    const text = "API_SECRET='alpha1234\nbravo5678'";
    const redacted = redactSensitiveData(text);
    expect(redacted).toContain('[REDACTED_ENV_SECRET]');
    expect(redacted).not.toContain('bravo5678');
  });

  it('still redacts single-line assignments', () => {
    expect(redactSensitiveData('DB_PASSWORD=hunter2 npm test')).toBe(
      'DB_PASSWORD=[REDACTED_ENV_SECRET] npm test',
    );
  });

  it('leaves multi-line text without a secret assignment untouched', () => {
    const text = 'first line\nsecond line\nthird line';
    expect(redactSensitiveData(text)).toBe(text);
  });
});
