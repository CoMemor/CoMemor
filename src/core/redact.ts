// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Redaction engine: Layered pattern matching + Shannon entropy detection.
 * ADR-005 compliant.
 *
 * Hardened for Phase 1/Prompt 2:
 * - Authorization: Bearer token pattern
 * - Key-name-aware environment variable secret assignments (*_PASSWORD, *_TOKEN, *_SECRET, etc.)
 * - Expanded connection string URI credentials (mongodb, postgres, mysql, redis, amqp, etc.)
 * - Provider token formats (Slack, HuggingFace, Google API keys)
 * - Avoids false positives on configuration keys (e.g. TOKEN_EXPIRY, PASSWORD_MIN_LENGTH)
 * - Shannon entropy analysis for high-entropy tokens
 */

const GITHUB_PAT_REGEX = /(?:gh[pousr]_[A-Za-z0-9_]{10,255}|github_pat_[A-Za-z0-9_]{22,255})/g;
const ANTHROPIC_KEY_REGEX = /sk-ant-api03-[A-Za-z0-9_-]{20,}/g;
const OPENAI_KEY_REGEX = /sk-[A-Za-z0-9_-]{20,}/g;
const AWS_KEY_REGEX = /(?:A3T[A-Z0-9]|AKIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASIA)[A-Z0-9]{16}/g;
const SLACK_TOKEN_REGEX = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const HF_TOKEN_REGEX = /\bhf_[A-Za-z0-9]{34,}\b/g;
const GOOGLE_API_KEY_REGEX = /\bAIza[0-9A-Za-z-_]{35}\b/g;
const JWT_REGEX = /ey[A-Za-z0-9-_=]+\.ey[A-Za-z0-9-_=]+\.[A-Za-z0-9-_.+/=]*/g;
const PEM_KEY_REGEX =
  /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]+PRIVATE KEY-----|$)/g;

/** Authorization / Proxy-Authorization / X-Api-Key headers (Bearer, Basic, Token, ApiKey, Digest) */
const BEARER_AUTH_REGEX = /Authorization:\s*Bearer\s+[^\s'",}]+/gi;
const BASIC_TOKEN_AUTH_REGEX =
  /((?:Proxy-)?Authorization:\s*(?:Basic|Token|ApiKey)\s+)[^\s'",}\r\n]+/gi;
const DIGEST_AUTH_REGEX = /((?:Proxy-)?Authorization:\s*Digest\s+)[^\r\n]+/gi;
const X_API_KEY_HEADER_REGEX = /(X-Api-Key:\s*)[^\s'",}\r\n]+/gi;

/**
 * Key-name-aware secret assignments in environment/command contexts (e.g. DB_PASSWORD="secret", API_KEY=abc, DB_SECRET_KEY=xyz, AWS_SECRET_ACCESS_KEY=xyz).
 * Negative lookahead prevents false-positives on non-secret config keys
 * such as TOKEN_EXPIRY, PASSWORD_MIN_LENGTH, SECRET_FILE, etc.
 */
const ENV_SECRET_KEY_BODY =
  '[A-Za-z0-9_]*(?:PASSWORD|PASSWD|TOKEN|SECRET|APIKEY|API_KEY|AUTH|CREDENTIAL|PRIVATE_KEY)(?:_(?:ACCESS|KEY|VALUE|VAL|HASH|STR|PASS|SECRET|TOKEN|DATA|PROD|DEV|STAGING|V\\d+))*(?!(?:_LENGTH|_MIN|_MAX|_EXPIRY|_COUNT|_TIMEOUT|_DIR|_PATH|_FILE|_URL|_TYPE))\\b';

const ENV_SECRET_ASSIGNMENT_REGEX = new RegExp(
  `(^|[\\s,;])(?:export\\s+)?(${ENV_SECRET_KEY_BODY}\\s*=\\s*)(?:"(?:\\\\[^\\r\\n]|[^"\\\\\\r\\n])*"|'(?:\\\\[^\\r\\n]|[^'\\\\\\r\\n])*'|[^\\s\\r\\n]+)`,
  'gim',
);

const ENV_SECRET_SINGLE_ARG_REGEX = new RegExp(
  `^((?:export\\s+)?${ENV_SECRET_KEY_BODY}\\s*=\\s*)[\\s\\S]*$`,
  'i',
);

/** JSON credential fields such as {"password": "secret", "apiKey": "xyz", "db_password": "secret"} */
const JSON_SECRET_FIELD_REGEX =
  /("(?:db_?password|aws_?secret_?access_?key|authorization|x-?api-?key|password|passwd|secret_?key|secret|session_?token|bearer_?token|token|access_?token|refresh_?token|id_?token|api_?key|client_?secret|private_?key|auth_?token)"\s*:\s*")((?:\\.|[^"\\\r\n])+)(")/gi;

/** Database and service connection strings with credentials (postgres, mysql, mongodb, redis, etc.) */
const URI_CREDENTIALS_REGEX =
  /((?:[a-zA-Z][a-zA-Z0-9+.-]*):\/\/)[^\s:@/'"]+:[^\s/'"]+(@[^\s/'":]+)/g;

/**
 * Calculates Shannon entropy: H(X) = -sum(P(x) * log2(P(x)))
 */
export function calculateShannonEntropy(str: string): number {
  if (!str || str.length === 0) return 0;
  const frequencies = new Map<string, number>();
  for (const char of str) {
    frequencies.set(char, (frequencies.get(char) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of frequencies.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Synchronously redacts known credential patterns, key-value secrets, and high-entropy tokens.
 */
export function redactSensitiveData(text: string): string {
  if (!text) return '';

  let sanitized = text;

  // Tier 1: Known structured secret patterns
  sanitized = sanitized.replace(PEM_KEY_REGEX, '[REDACTED_PRIVATE_KEY]');
  sanitized = sanitized.replace(GITHUB_PAT_REGEX, '[REDACTED_GITHUB_TOKEN]');
  sanitized = sanitized.replace(ANTHROPIC_KEY_REGEX, '[REDACTED_API_KEY]');
  sanitized = sanitized.replace(OPENAI_KEY_REGEX, '[REDACTED_API_KEY]');
  sanitized = sanitized.replace(AWS_KEY_REGEX, '[REDACTED_AWS_KEY]');
  sanitized = sanitized.replace(SLACK_TOKEN_REGEX, '[REDACTED_SLACK_TOKEN]');
  sanitized = sanitized.replace(HF_TOKEN_REGEX, '[REDACTED_HF_TOKEN]');
  sanitized = sanitized.replace(GOOGLE_API_KEY_REGEX, '[REDACTED_GOOGLE_KEY]');
  sanitized = sanitized.replace(BEARER_AUTH_REGEX, 'Authorization: Bearer [REDACTED_BEARER_TOKEN]');
  sanitized = sanitized.replace(BASIC_TOKEN_AUTH_REGEX, '$1[REDACTED_AUTH_HEADER]');
  sanitized = sanitized.replace(DIGEST_AUTH_REGEX, '$1[REDACTED_AUTH_HEADER]');
  sanitized = sanitized.replace(X_API_KEY_HEADER_REGEX, '$1[REDACTED_API_KEY]');
  sanitized = sanitized.replace(ENV_SECRET_ASSIGNMENT_REGEX, '$1$2[REDACTED_ENV_SECRET]');
  sanitized = sanitized.replace(JSON_SECRET_FIELD_REGEX, '$1[REDACTED_JSON_SECRET]$3');
  sanitized = sanitized.replace(URI_CREDENTIALS_REGEX, '$1[REDACTED_CREDENTIALS]$2');
  sanitized = sanitized.replace(JWT_REGEX, '[REDACTED_JWT]');

  // Tier 2: Shannon entropy analysis on candidate tokens (>= 20 chars)
  const tokenRegex = /[A-Za-z0-9+/=_-]{20,}/g;
  sanitized = sanitized.replace(tokenRegex, (token) => {
    // Skip tokens that are already redacted markers or repeated chars
    if (token.startsWith('[REDACTED_')) return token;
    const entropy = calculateShannonEntropy(token);
    // Base64/alphanumeric threshold: 4.5 bits/char for strings >= 24 chars
    if (token.length >= 24 && entropy >= 4.5) {
      return '[REDACTED_HIGH_ENTROPY]';
    }
    return token;
  });

  return sanitized;
}

/**
 * Redacts a single post-tokenization command argument.
 * Because command tokenization strips outer quotes and unescapes quotes, a secret env assignment
 * such as `DB_PASSWORD="my secret"` arrives as a single argument containing spaces or unmatched
 * quotes. Redact the entire value when the argument itself is an env secret assignment, then
 * fall back to full layered redaction for all other arguments.
 */
export function redactCommandArg(arg: string): string {
  if (!arg) return '';
  if (ENV_SECRET_SINGLE_ARG_REGEX.test(arg)) {
    return arg.replace(ENV_SECRET_SINGLE_ARG_REGEX, '$1[REDACTED_ENV_SECRET]');
  }
  return redactSensitiveData(arg);
}
