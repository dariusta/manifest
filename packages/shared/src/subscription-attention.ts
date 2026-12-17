/**
 * Which subscription health results belong in the "needs attention" surface.
 *
 * One rule: the stored login was rejected and the operator must sign in
 * again. Quota, rate limits, provider hiccups, and failures whose wording
 * merely resembles a dead subscription are not attention — they resolve on
 * their own, and the plan-usage page already reports quota state.
 */

export type AttentionStatus = 'needs_reconnect';

/**
 * Decide whether a connection-test result belongs in the "needs attention"
 * surface. Only `needs_reconnect` counts; everything else stays quiet.
 * The status union is structural (not imported) so backend and frontend can
 * each pass their own `ConnectionTestStatus` type.
 */
export function subscriptionNeedsAttention(
  status: 'ok' | 'untestable' | 'needs_reconnect' | 'failed',
): AttentionStatus | null {
  return status === 'needs_reconnect' ? 'needs_reconnect' : null;
}
