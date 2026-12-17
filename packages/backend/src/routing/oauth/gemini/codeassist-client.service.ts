/**
 * Cloud Code client — talks to Antigravity's Cloud Code Assist API
 * (`daily-cloudcode-pa.googleapis.com/v1internal:*`, with production
 * `cloudcode-pa.googleapis.com` as fallback).
 *
 * Gemini OAuth tokens for personal Google accounts cannot hit
 * `generativelanguage.googleapis.com` directly: that API needs either an
 * API key or a billed GCP project for quota attribution. Cloud Code is
 * what Antigravity (`agy`) uses after Google shut down Gemini Code Assist
 * for individuals.
 *
 * Two responsibilities:
 *
 *   1. **Onboarding** — first time we see an OAuth token, call
 *      `:loadCodeAssist` to discover the user's tier + assigned project,
 *      then `:onboardUser` if they don't have one yet. The resulting
 *      project id is persisted in the OAuth token blob's `u` field.
 *   2. **Envelope wrap/unwrap** — every chat request must be wrapped as
 *      `{ model, project, request: <standard-Gemini-payload> }`; responses
 *      come back as `{ response: <standard-Gemini-payload>, ... }`.
 *      Streaming chunks have the same wrapper shape.
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  ANTIGRAVITY_CLIENT_METADATA,
  ANTIGRAVITY_ENDPOINT_DAILY,
  ANTIGRAVITY_ENDPOINT_PROD,
  buildAntigravitySubscriptionHeaders,
} from '../../../common/constants/subscription-clients';
import { scrubSecrets } from '../../../common/utils/secret-scrub';

const CODE_ASSIST_VERSION = 'v1internal';
const CODE_ASSIST_OPERATION_POLL_MS = 5_000;
const CODE_ASSIST_OPERATION_MAX_POLLS = 12;
const CODE_ASSIST_ENDPOINTS = [ANTIGRAVITY_ENDPOINT_DAILY, ANTIGRAVITY_ENDPOINT_PROD] as const;

const CLIENT_METADATA = {
  ...ANTIGRAVITY_CLIENT_METADATA,
  pluginVersion: '0.1.0',
} as const;

export interface OnboardResult {
  /** The cloudaicompanionProject id to send on every subsequent request. */
  projectId: string;
  /** The tier id ('free-tier' or 'standard-tier'). */
  tierId: string;
}

export interface AccountProbeOk {
  /** Cloud Code recognises the account (a project or tier is on record). */
  ok: true;
  projectId: string | null;
}

export interface AccountProbeFailed {
  ok: false;
  httpStatus: number | null;
  message: string;
  /** The login itself works, but the account must be signed in again to repair it. */
  signInRequired?: boolean;
}

/**
 * Read-only account check: is this OAuth token still attached to a live
 * Cloud Code account? Pure identity — no completion is burned, so it never
 * trips usage limits, and it tolerates the "Requested entity was not found"
 * shape that generateContent returns for missing projects.
 */
export class CodeAssistAccountProbe {
  static async check(
    callLoad: (body: Record<string, unknown>) => Promise<LoadCodeAssistResponse>,
    storedProjectId?: string,
  ): Promise<AccountProbeOk | AccountProbeFailed> {
    const attempt = (projectId?: string) =>
      callLoad(
        projectId
          ? { cloudaicompanionProject: projectId, metadata: CLIENT_METADATA }
          : { metadata: CLIENT_METADATA },
      );
    const stored = storedProjectId?.trim();
    // Set when Cloud Code rejected the stored project and the account had to
    // be looked up without it.
    let storedRejected = false;
    let loaded: LoadCodeAssistResponse;
    try {
      try {
        loaded = await attempt(stored);
      } catch (error) {
        if (!stored || !(error instanceof Error) || !error.message.includes('failed (404)'))
          throw error;
        storedRejected = true;
        loaded = await attempt();
      }
    } catch (error) {
      const match = error instanceof Error && /failed \((\d{3})\)/.exec(error.message);
      // Inconclusive, not a rejected login: a 404 means "no account record
      // here" (how the daily endpoint answers healthy accounts), and 5xx or a
      // timeout says nothing about the login. Only 401/403 reach the caller as
      // a sign-in failure.
      return {
        ok: false,
        httpStatus: match ? Number(match[1]) : null,
        message: 'Could not verify the Google Cloud Code account.',
      };
    }
    const project = loaded.cloudaicompanionProject ?? null;
    const tier = loaded.paidTier?.id ?? loaded.currentTier?.id;
    if (tier) {
      // Inference keeps sending the stored project. When Cloud Code now answers
      // with a different one the route stays broken until onboarding runs
      // again, and a re-sign-in is what runs it. Reporting healthy here would
      // hide that.
      if (storedRejected && project && project !== stored) {
        return {
          ok: false,
          signInRequired: true,
          httpStatus: null,
          message: "This account's Cloud Code project changed. Sign in again to relink it.",
        };
      }
      return { ok: true, projectId: project };
    }
    // Token is valid but Cloud Code records no tier for this account:
    // the subscription has stopped working until the user signs in again.
    return {
      ok: false,
      httpStatus: null,
      message:
        'Google Cloud Code has no active tier for this account. Sign in again to relink this subscription.',
    };
  }
}

interface LoadCodeAssistResponse {
  currentTier?: CodeAssistTier | null;
  cloudaicompanionProject?: string | null;
  allowedTiers?: CodeAssistTier[] | null;
  ineligibleTiers?: CodeAssistIneligibleTier[] | null;
  paidTier?: CodeAssistTier | null;
}

interface CodeAssistTier {
  id?: string;
  name?: string;
  isDefault?: boolean;
  userDefinedCloudaicompanionProject?: boolean | null;
}

interface CodeAssistIneligibleTier {
  reasonMessage?: string;
}

interface LongRunningOperation {
  done?: boolean;
  name?: string;
  response?: { cloudaicompanionProject?: { id?: string } };
}

@Injectable()
export class CodeAssistClientService {
  private readonly logger = new Logger(CodeAssistClientService.name);

  /**
   * Read-only `:loadCodeAssist` with the client's own daily → prod 404
   * fallback. Exists so the identity probe gets the same resilience as
   * onboarding without duplicating the endpoint loop.
   */
  async loadAccount(
    accessToken: string,
    body: Record<string, unknown>,
  ): Promise<LoadCodeAssistResponse> {
    return this.callJson<LoadCodeAssistResponse>(
      ':loadCodeAssist',
      accessToken,
      body,
      AbortSignal.timeout(10_000),
    );
  }

  /**
   * One-time-per-user setup. Returns the project id that must be sent on
   * every chat request thereafter. Idempotent — safe to call repeatedly.
   */
  async onboard(accessToken: string, requestedProjectId?: string): Promise<OnboardResult> {
    const explicitProjectId = requestedProjectId?.trim() || undefined;
    const loadMetadata = explicitProjectId
      ? { ...CLIENT_METADATA, duetProject: explicitProjectId }
      : CLIENT_METADATA;
    const loaded = await this.callJson<LoadCodeAssistResponse>(':loadCodeAssist', accessToken, {
      ...(explicitProjectId ? { cloudaicompanionProject: explicitProjectId } : {}),
      metadata: loadMetadata,
    });
    const existingProject = loaded.cloudaicompanionProject;
    const currentTierId = loaded.paidTier?.id ?? loaded.currentTier?.id ?? 'standard-tier';
    if (existingProject && loaded.currentTier) {
      return { projectId: existingProject, tierId: currentTierId };
    }
    if (loaded.currentTier) {
      if (explicitProjectId) {
        return { projectId: explicitProjectId, tierId: currentTierId };
      }
      this.throwEligibilityOrProjectError(loaded);
    }

    // Match Google's CLI: only an explicitly-default tier can be
    // auto-selected. Taking allowedTiers[0] can accidentally select the
    // standard tier, which requires a caller-supplied Google Cloud project.
    const tier = loaded.allowedTiers?.find((candidate) => candidate.isDefault) ?? {
      id: 'legacy-tier',
      userDefinedCloudaicompanionProject: true,
    };
    if (!tier.id) this.throwEligibilityOrProjectError(loaded);
    const isFreeTier = tier.id === 'free-tier';
    if (!isFreeTier && !explicitProjectId) this.throwEligibilityOrProjectError(loaded);

    const onboardMetadata = explicitProjectId && !isFreeTier ? loadMetadata : CLIENT_METADATA;
    const lro = await this.callJson<LongRunningOperation>(':onboardUser', accessToken, {
      tierId: tier.id,
      ...(explicitProjectId && !isFreeTier ? { cloudaicompanionProject: explicitProjectId } : {}),
      metadata: onboardMetadata,
    });
    const completed = await this.waitForOperation(lro, accessToken);
    const projectId = completed.response?.cloudaicompanionProject?.id ?? explicitProjectId;
    if (!projectId) {
      this.throwEligibilityOrProjectError(loaded);
    }
    return { projectId, tierId: tier.id };
  }

  private throwEligibilityOrProjectError(loaded: LoadCodeAssistResponse): never {
    const reasons = (loaded.ineligibleTiers ?? [])
      .map((tier) => tier.reasonMessage?.trim())
      .filter((reason): reason is string => Boolean(reason));
    if (reasons.length > 0) {
      throw new Error(`Google Cloud Code is unavailable for this account: ${reasons.join(', ')}`);
    }
    throw new Error(
      'Google sign-in succeeded, but this account requires a Google Cloud project ID. Enter the project ID in Manifest and sign in again.',
    );
  }

  private async waitForOperation(
    lro: LongRunningOperation,
    accessToken: string,
  ): Promise<LongRunningOperation> {
    let current = lro;
    for (let poll = 0; poll < CODE_ASSIST_OPERATION_MAX_POLLS && current.done !== true; poll++) {
      if (!current.name) {
        throw new Error('Cloud Code onboardUser operation returned no operation name.');
      }
      await new Promise((resolve) => setTimeout(resolve, CODE_ASSIST_OPERATION_POLL_MS));
      current = await this.callOperation(current.name, accessToken);
    }
    if (current.done !== true) {
      throw new Error('Cloud Code onboardUser operation did not complete.');
    }
    return current;
  }

  private async callJson<T>(
    method: ':loadCodeAssist' | ':onboardUser',
    accessToken: string,
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<T> {
    let lastError: Error | undefined;
    for (const base of CODE_ASSIST_ENDPOINTS) {
      const url = `${base}/${CODE_ASSIST_VERSION}${method}`;
      try {
        return await this.postJson<T>(url, accessToken, body, `Cloud Code ${method}`, signal);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));
        if (!this.shouldFallbackToNextEndpoint(lastError)) {
          throw lastError;
        }
        this.logger.warn(
          `Cloud Code ${method} failed on ${base}; trying next endpoint. ${lastError.message}`,
        );
      }
    }
    throw lastError ?? new Error(`Cloud Code ${method} failed`);
  }

  private shouldFallbackToNextEndpoint(error: Error): boolean {
    const match = error.message.match(/failed \((\d+)\)/);
    if (!match) return true;
    const status = Number(match[1]);
    return status >= 500 || status === 404;
  }

  private async postJson<T>(
    url: string,
    accessToken: string,
    body: Record<string, unknown>,
    label: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await fetch(url, {
      method: 'POST',
      ...(signal ? { signal } : {}),
      headers: buildAntigravitySubscriptionHeaders(accessToken),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      // An unreadable body must not hide the status: the health check reads it.
      const text = await response.text().catch(() => '');
      this.logger.error(`${label} failed (${response.status}): ${scrubSecrets(text)}`);
      throw new Error(`${label} failed (${response.status})`);
    }
    return (await response.json()) as T;
  }

  private async callOperation(name: string, accessToken: string): Promise<LongRunningOperation> {
    let lastError: Error | undefined;
    for (const base of CODE_ASSIST_ENDPOINTS) {
      const url = `${base}/${CODE_ASSIST_VERSION}/${name}`;
      const response = await fetch(url, {
        method: 'GET',
        headers: buildAntigravitySubscriptionHeaders(accessToken),
      });
      if (response.ok) {
        return (await response.json()) as LongRunningOperation;
      }
      const text = await response.text();
      lastError = new Error(`Cloud Code operation ${name} failed (${response.status})`);
      this.logger.error(`${lastError.message}: ${scrubSecrets(text)}`);
      if (response.status < 500 && response.status !== 404) {
        throw lastError;
      }
    }
    throw lastError ?? new Error(`Cloud Code operation ${name} failed`);
  }
}
