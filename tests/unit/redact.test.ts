// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

import { describe, it, expect } from 'vitest';
import { redactSensitiveData, calculateShannonEntropy } from '../../src/core/redact.js';

describe('redactSensitiveData', () => {
  it('redacts GitHub personal access tokens', () => {
    const raw = 'Error: authentication failed with token ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';
    const clean = redactSensitiveData(raw);
    expect(clean).not.toContain('ghp_');
    expect(clean).toContain('[REDACTED_GITHUB_TOKEN]');
  });

  it('redacts OpenAI and Anthropic API keys', () => {
    const raw = 'Failed with sk-1234567890abcdefABCDEF123456 and sk-ant-api03-abcdef1234567890';
    const clean = redactSensitiveData(raw);
    expect(clean).toContain('[REDACTED_API_KEY]');
    expect(clean).not.toContain('sk-1234567890');
    expect(clean).not.toContain('sk-ant-api03');
  });

  it('redacts basic auth credentials in URLs', () => {
    const raw =
      'FetchError: failed to connect to https://admin:superSecret123@internal.repo.com/api';
    const clean = redactSensitiveData(raw);
    expect(clean).not.toContain('superSecret123');
    expect(clean).toContain('https://[REDACTED_CREDENTIALS]@internal.repo.com/api');
  });

  it('redacts high entropy tokens via Shannon entropy threshold', () => {
    // 40 random base64 characters
    const highEntropy = '4fG9kLm2PqRsTuVwXyZ0123456789aBcDeFgHiJk';
    const entropy = calculateShannonEntropy(highEntropy);
    expect(entropy).toBeGreaterThanOrEqual(4.5);

    const text = `Received invalid signature: ${highEntropy} at line 4`;
    const clean = redactSensitiveData(text);
    expect(clean).toContain('[REDACTED_HIGH_ENTROPY]');
    expect(clean).not.toContain(highEntropy);
  });

  it('redacts npm, PyPI, GitLab, and Stripe tokens', () => {
    const npmTok = 'npm_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const pypiTok = 'pypi-AgEI' + 'cHlwaS5vcmcCJGY1234567890abcdef';
    const gitlabTok = 'glpat-' + 'AbCdEf1234567890GhIj';
    const stripeTok = 'sk_live_' + '1234567890AbCdEfGhIj';
    const raw = [npmTok, pypiTok, gitlabTok, stripeTok].join(' ');
    const clean = redactSensitiveData(raw);
    expect(clean).toContain('[REDACTED_NPM_TOKEN]');
    expect(clean).toContain('[REDACTED_PYPI_TOKEN]');
    expect(clean).toContain('[REDACTED_GITLAB_TOKEN]');
    expect(clean).toContain('[REDACTED_STRIPE_KEY]');
    expect(clean).not.toContain('npm_AbCd');
    expect(clean).not.toContain('pypi-AgEI');
    expect(clean).not.toContain('glpat-AbCd');
    expect(clean).not.toContain('sk_live_');
  });
});
