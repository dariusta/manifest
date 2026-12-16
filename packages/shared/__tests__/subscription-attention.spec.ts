import { describe, expect, it } from '@jest/globals';
import { subscriptionNeedsAttention } from '../src/subscription-attention';

describe('subscriptionNeedsAttention', () => {
  it('stays quiet on ok and untestable', () => {
    expect(subscriptionNeedsAttention('ok', 'Replied in 100ms.')).toBeNull();
    expect(subscriptionNeedsAttention('untestable', 'No models discovered yet.')).toBeNull();
  });

  it('flags a dead credential as needs_reconnect (additive classifier)', () => {
    expect(subscriptionNeedsAttention('needs_reconnect', 'Stored credential expired.')).toBe(
      'needs_reconnect',
    );
  });

  it('stays quiet on quota exhaustion and rate limits', () => {
    expect(
      subscriptionNeedsAttention('failed', 'The usage limit has been reached'),
    ).toBeNull();
    expect(
      subscriptionNeedsAttention('failed', 'Weekly/Monthly Limit Exhausted. Resets 2026-12-10.'),
    ).toBeNull();
    expect(
      subscriptionNeedsAttention('failed', 'Your token-plan 1-month quota has been exhausted.'),
    ).toBeNull();
    expect(subscriptionNeedsAttention('failed', 'Rate limit exceeded, retry in 30s.', 429)).toBeNull();
  });

  it('stays quiet on transient provider hiccups', () => {
    expect(
      subscriptionNeedsAttention('failed', 'Provider did not respond within 20s.'),
    ).toBeNull();
    expect(subscriptionNeedsAttention('failed', 'Bad gateway', 502)).toBeNull();
    expect(subscriptionNeedsAttention('failed', 'Internal server error', 500)).toBeNull();
  });

  it('flags a genuinely dead subscription as stopped_working', () => {
    expect(
      subscriptionNeedsAttention('failed', 'Subscription cancelled at period end.'),
    ).toBe('stopped_working');
    expect(
      subscriptionNeedsAttention('failed', 'No active plan for this account.'),
    ).toBe('stopped_working');
    expect(
      subscriptionNeedsAttention('failed', 'This account has been disabled.', 403),
    ).toBe('needs_reconnect');
  });

  it('maps 401/403 to needs_reconnect regardless of message', () => {
    expect(subscriptionNeedsAttention('failed', 'Something broke upstream.', 401)).toBe(
      'needs_reconnect',
    );
    expect(subscriptionNeedsAttention('failed', 'Something broke upstream.', 403)).toBe(
      'needs_reconnect',
    );
  });

  it('ignores unknown failures rather than crying wolf', () => {
    expect(subscriptionNeedsAttention('failed', 'Something odd happened.', 418)).toBeNull();
  });
});
