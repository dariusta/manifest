/**
 * Which subscription health results belong in the "needs attention" surface.
 *
 * "Needs attention" means the operator must act: sign in again, or the
 * subscription itself has stopped working. Temporary quota, rate limits, and
 * transport hiccups are *not* attention — they resolve on their own and the
 * plan-usage page already reports quota state.
 */

export type AttentionStatus = 'needs_reconnect' | 'stopped_working';

/** Quota / usage-cap errors: temporary, resolve on their own. Never attention. */
const QUOTA_RE =
  /usage limit|quota|limit exhausted|limit reached|rate.?limit|too many requests|capacity|out of credits|insufficient credit|credits exhausted/i;

/** Transient probe failures: the provider hiccuped, not the subscription. */
const TRANSIENT_RE =
  /timed out|timeout|did not respond|network|econnreset|etimedout|socket hang up|could not reach|temporar|unavailable|service unavailable|bad gateway|gateway timeout|internal server error|\b50[0-3]\b/i;

/**
 * A stopped-working subscription: cancelled, revoked, disabled, plan gone.
 * `failed` + one of these is attention; `failed` alone is not.
 */
const DEAD_RE =
  /cancel|revok|suspend|deactivat|disabled|terminat|closed account|account (not found|deleted)|no active (plan|subscription)|plan (expired|inactive|not active)|payment (failed|required)|not entitled|forbidden|unauthorized|access denied|invalid (grant|token|credential|api key|subscription)|sign in again|reconnect/i;

/**
 * HTTP statuses such that a probe reply means attention rather than noise.
 * 401/403 always do (the credential is dead); everything else is decided by
 * the message text.
 */
export function attentionStatusForHttpStatus(httpStatus: number | null): AttentionStatus | null {
  if (httpStatus === 401 || httpStatus === 403) return 'needs_reconnect';
  return null;
}

/**
 * Decide whether a connection-test result belongs in the "needs attention"
 * surface. Returns the attention kind, or null when it should stay quiet.
 * The status union is structural (not imported) so backend and frontend can
 * each pass their own `ConnectionTestStatus` type.
 */
export function subscriptionNeedsAttention(
  status: 'ok' | 'untestable' | 'needs_reconnect' | 'failed',
  message: string,
  httpStatus: number | null = null,
): AttentionStatus | null {
  if (status === 'ok' || status === 'untestable') return null;
  if (status === 'needs_reconnect') return 'needs_reconnect';
  // `failed`: only subscription death is attention; quota and provider
  // hiccups are not.
  if (QUOTA_RE.test(message)) return null;
  if (TRANSIENT_RE.test(message)) return null;
  const byStatus = attentionStatusForHttpStatus(httpStatus);
  if (byStatus) return byStatus;
  if (DEAD_RE.test(message)) return 'stopped_working';
  return null;
}
