/**
 * Client identification strings sent to subscription backends that gate model
 * lists or requests by client version. Lifted into one place so bumping a
 * version when an upstream releases a new model is a single edit.
 *
 * Codex (`https://chatgpt.com/backend-api/codex/...`): the `client_version`
 * URL param is enforced — older versions silently receive an older model
 * subset (each catalog entry carries a `minimal_client_version`). Model
 * discovery therefore resolves the current stable `@openai/codex` release at
 * runtime (`refreshCodexCliVersion`); `CODEX_CLI_VERSION` is only the
 * fallback used until that lookup succeeds. The user-agent string is not
 * enforced, so it stays synthetic.
 *
 * Claude (`https://api.anthropic.com/...`): model gates validate the Claude
 * Code version embedded in the user-agent. Keep it at or above the minimum
 * required by the newest curated subscription model.
 *
 * IMPORTANT: the header set below is a byte-for-byte copy of the known-good
 * implementation (vyctncao/manifest-workspaces). `oauth-2025-04-20` MUST be
 * present in `anthropic-beta` on every subscription request: it declares the
 * caller as a first-party Claude Code OAuth client. Without it Anthropic
 * classifies the Bearer token as a third-party app and draws from extra
 * usage ("Third-party apps now draw from your extra usage…") instead of the
 * plan limits. Live Claude Code traffic that Anthropic bills as included usage
 * identifies as `claude-cli/<version> (external, sdk-cli)`, spoofs the Mac
 * stainless metadata, and includes `fallback-credit-2026-06-01` plus stable
 * `x-claude-code-session-id` / `x-claude-code-agent-id` / `x-forwarded-server`.
 *
 * Copilot (`https://api.githubcopilot.com/...`): GitHub validates the
 * `Editor-Version` and `Editor-Plugin-Version` headers; both are bumped
 * together when GitHub deprecates an older pair.
 */

import { createHash, randomUUID } from 'crypto';

export const CODEX_CLI_VERSION = '0.164.0';
export const CODEX_CLI_ORIGINATOR = 'codex_cli_rs';
export const CODEX_CLI_USER_AGENT = 'codex_cli_rs/0.0.0 (Unknown 0; unknown) unknown';
// The `latest` dist-tag only ever names a stable release; prereleases ship
// under `alpha`. Codex itself sends a bare major.minor.patch.
const CODEX_CLI_PACKAGE_URL = 'https://registry.npmjs.org/@openai%2fcodex/latest';
const STABLE_VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
let currentCodexCliVersion = CODEX_CLI_VERSION;

export function getCodexCliVersion(): string {
  return currentCodexCliVersion;
}

export function codexModelsUrl(): string {
  return `https://chatgpt.com/backend-api/codex/models?client_version=${getCodexCliVersion()}`;
}

function compareStableVersions(a: string, b: string): number {
  const left = STABLE_VERSION_RE.exec(a)!;
  const right = STABLE_VERSION_RE.exec(b)!;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Adopt the current stable Codex CLI release so the Codex models endpoint
 * returns the newest catalog. Never moves backwards: a rolled-back `latest`
 * tag must not hide models an earlier, higher version already unlocked.
 * Returns the version in effect, or null when the registry lookup failed.
 */
export async function refreshCodexCliVersion(): Promise<string | null> {
  try {
    const response = await fetch(CODEX_CLI_PACKAGE_URL, {
      signal: AbortSignal.timeout(VERSION_FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { version?: unknown };
    if (typeof body.version !== 'string' || !STABLE_VERSION_RE.test(body.version)) return null;
    if (compareStableVersions(body.version, currentCodexCliVersion) > 0) {
      currentCodexCliVersion = body.version;
    }
    return currentCodexCliVersion;
  } catch {
    return null;
  }
}

// Haiku 5.5 requires Claude Code 2.1.293 or later.
export const CLAUDE_CODE_VERSION = '2.1.293';
const CLAUDE_CODE_PACKAGE_URL = 'https://registry.npmjs.org/@anthropic-ai%2fclaude-code/latest';
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const VERSION_FETCH_TIMEOUT_MS = 10_000;
let currentClaudeCodeVersion = CLAUDE_CODE_VERSION;

export function getClaudeCodeVersion(): string {
  return currentClaudeCodeVersion;
}

export async function refreshClaudeCodeVersion(): Promise<string | null> {
  try {
    const response = await fetch(CLAUDE_CODE_PACKAGE_URL, {
      signal: AbortSignal.timeout(VERSION_FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { version?: unknown };
    if (typeof body.version !== 'string' || !VERSION_RE.test(body.version)) return null;
    currentClaudeCodeVersion = body.version;
    return currentClaudeCodeVersion;
  } catch {
    return null;
  }
}

export const CLAUDE_CODE_STAINLESS_PACKAGE_VERSION = '0.112.1';
export const CLAUDE_CODE_STAINLESS_RUNTIME_VERSION = 'v26.3.0';
export const CLAUDE_CODE_BETA_FLAGS = [
  'claude-code-20250219',
  'oauth-2025-04-20',
  'interleaved-thinking-2025-05-14',
  'thinking-token-count-2026-05-13',
  'context-management-2025-06-27',
  'prompt-caching-scope-2026-01-05',
  'mid-conversation-system-2026-04-07',
  'advisor-tool-2026-03-01',
  'advanced-tool-use-2025-11-20',
  'effort-2025-11-24',
  'fallback-credit-2026-06-01',
].join(',');

/** Compatibility identity owned by Manifest for Anthropic subscription calls. */
export const CLAUDE_CODE_PROVIDER_OWNED_HEADERS = Object.freeze([
  'anthropic-version',
  'anthropic-beta',
  'anthropic-dangerous-direct-browser-access',
  'user-agent',
  'accept',
  'x-app',
  'x-claude-code-session-id',
  'x-claude-code-agent-id',
  // Billing attribution is Manifest's to set, never the caller's: a forwarded
  // value would bill the request against someone else's account.
  'x-anthropic-billing-header',
  // Live Claude Code always sends a synthetic forwarded-server id. Caller
  // values are stripped and replaced with Manifest's.
  'x-forwarded-server',
  'x-stainless-arch',
  // Real Claude Code no longer sends helper-method; keep it owned so a
  // leaked inbound value cannot ride through.
  'x-stainless-helper-method',
  'x-stainless-lang',
  'x-stainless-os',
  'x-stainless-package-version',
  'x-stainless-retry-count',
  'x-stainless-runtime',
  'x-stainless-runtime-version',
  'x-stainless-timeout',
]);

export function claudeCodeStainlessArch(arch = process.arch): string {
  switch (arch) {
    case 'arm64':
      return 'arm64';
    case 'x64':
      return 'x64';
    default:
      return `Other:${arch}`;
  }
}

export function claudeCodeStainlessOs(platform = process.platform): string {
  switch (platform) {
    case 'darwin':
      return 'MacOS';
    case 'linux':
      return 'Linux';
    case 'win32':
      return 'Windows';
    case 'freebsd':
      return 'FreeBSD';
    default:
      return `Other:${platform}`;
  }
}

/** Live Claude Code CLI identity Anthropic bills as included usage. */
export function claudeCodeSessionIdentity(seed?: string): {
  sessionId: string;
  agentId: string;
  forwardedServer: string;
} {
  const material = seed?.trim() ? seed : randomUUID();
  const sessionBytes = Buffer.from(
    createHash('sha256').update(`claude-code:${material}`).digest().subarray(0, 16),
  );
  sessionBytes[6] = (sessionBytes[6] & 0x0f) | 0x40;
  sessionBytes[8] = (sessionBytes[8] & 0x3f) | 0x80;
  const hex = sessionBytes.toString('hex');
  const rest = createHash('sha256').update(`claude-code-ids:${material}`).digest('hex');
  return {
    sessionId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`,
    agentId: rest.slice(0, 17),
    forwardedServer: rest.slice(17, 29),
  };
}

export const buildClaudeCodeSubscriptionHeaders = (
  apiKey: string,
  identityKey?: string,
): Record<string, string> => {
  const identity = claudeCodeSessionIdentity(identityKey);
  return {
    Authorization: `Bearer ${apiKey}`,
    accept: 'application/json',
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'anthropic-beta': CLAUDE_CODE_BETA_FLAGS,
    'anthropic-dangerous-direct-browser-access': 'true',
    'user-agent': `claude-cli/${getClaudeCodeVersion()} (external, sdk-cli)`,
    'x-app': 'cli',
    'x-claude-code-session-id': identity.sessionId,
    'x-claude-code-agent-id': identity.agentId,
    'x-forwarded-server': identity.forwardedServer,
    // Live Claude Code reports a Mac even when Manifest itself runs on Linux.
    'x-stainless-arch': 'arm64',
    'x-stainless-lang': 'js',
    'x-stainless-os': 'MacOS',
    'x-stainless-package-version': CLAUDE_CODE_STAINLESS_PACKAGE_VERSION,
    'x-stainless-retry-count': '0',
    'x-stainless-runtime': 'node',
    'x-stainless-runtime-version': CLAUDE_CODE_STAINLESS_RUNTIME_VERSION,
    'x-stainless-timeout': '600',
  };
};

export const COPILOT_EDITOR_VERSION = 'vscode/1.100.0';
export const COPILOT_PLUGIN_VERSION = 'copilot/1.300.0';

// Google shut down Gemini Code Assist for individuals. Personal Google
// subscriptions now authenticate as Antigravity (`agy`) against Cloud Code.
export const ANTIGRAVITY_CLI_VERSION = '2.32.1';
export const ANTIGRAVITY_ENDPOINT_DAILY = 'https://daily-cloudcode-pa.googleapis.com';
export const ANTIGRAVITY_ENDPOINT_PROD = 'https://cloudcode-pa.googleapis.com';

export function antigravityPlatform(_platform = process.platform): string {
  // Cloud Code's protobuf JSON parser currently rejects symbolic OS values
  // such as LINUX, WINDOWS, and MACOS with INVALID_ARGUMENT. The only stable
  // string enum accepted by loadCodeAssist/onboardUser is the zero value.
  return 'PLATFORM_UNSPECIFIED';
}

export function antigravityUserAgent(platform = process.platform, arch = process.arch): string {
  // Matches the documented Antigravity CLI / SDK client tag. Case matters:
  // the account and SDK surface both use a capital A.
  return `Antigravity/${ANTIGRAVITY_CLI_VERSION} ${platform}/${arch}`;
}

export const ANTIGRAVITY_CLIENT_METADATA = {
  ideType: 'ANTIGRAVITY',
  platform: antigravityPlatform(),
  pluginType: 'GEMINI',
} as const;

export const buildAntigravitySubscriptionHeaders = (apiKey: string): Record<string, string> => ({
  Authorization: `Bearer ${apiKey}`,
  'Content-Type': 'application/json',
  'User-Agent': antigravityUserAgent(),
  'X-Goog-Api-Client': 'google-cloud-sdk vscode_cloudshelleditor/0.1',
  'Client-Metadata': JSON.stringify(ANTIGRAVITY_CLIENT_METADATA),
});
