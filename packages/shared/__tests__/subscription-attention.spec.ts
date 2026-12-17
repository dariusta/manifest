import { describe, expect, it } from '@jest/globals';
import { subscriptionNeedsAttention } from '../src/subscription-attention';

describe('subscriptionNeedsAttention', () => {
  it('flags only an account that needs a new sign-in', () => {
    expect(subscriptionNeedsAttention('needs_reconnect')).toBe('needs_reconnect');
  });

  it.each(['ok', 'untestable', 'failed'] as const)('stays quiet on %s', (status) => {
    expect(subscriptionNeedsAttention(status)).toBeNull();
  });
});
