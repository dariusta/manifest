/**
 * Cache control injection utilities for providers that support
 * prompt caching via the OpenAI-compatible format.
 */

const CACHE_CONTROL = { type: 'ephemeral' } as const;

type OpenRouterCacheMode = 'anthropic' | 'message';

function withInjectedCacheControl(
  message: Record<string, unknown>,
): Record<string, unknown> | null {
  if (typeof message.content === 'string') {
    return {
      ...message,
      content: [
        {
          type: 'text',
          text: message.content,
          cache_control: CACHE_CONTROL,
        },
      ],
    };
  }

  if (!Array.isArray(message.content)) return null;
  const blocks = message.content as Array<Record<string, unknown>>;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (!block || typeof block !== 'object' || Array.isArray(block)) continue;
    const nextBlocks = [...blocks];
    nextBlocks[i] = { ...block, cache_control: CACHE_CONTROL };
    return { ...message, content: nextBlocks };
  }
  return null;
}

/**
 * Injects cache_control breakpoints into an OpenAI-format body for
 * OpenRouter requests targeting models that require explicit prompt caching.
 * Clones only the modified message/block/tool so shared fallback chatBody
 * objects are never mutated across provider hops.
 */
export function injectOpenRouterCacheControl(
  body: Record<string, unknown>,
  mode: OpenRouterCacheMode = 'anthropic',
): void {
  const messages = body.messages as Array<Record<string, unknown>> | undefined;
  if (!messages) return;

  if (mode === 'message') {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role !== 'system' && msg.role !== 'developer' && msg.role !== 'user') continue;
      const updated = withInjectedCacheControl(msg);
      if (updated) {
        const nextMessages = [...messages];
        nextMessages[i] = updated;
        body.messages = nextMessages;
        return;
      }
    }
    return;
  }

  // Find the last system/developer message and inject cache_control on its content
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== 'system' && msg.role !== 'developer') continue;

    const updated = withInjectedCacheControl(msg);
    if (updated) {
      const nextMessages = [...messages];
      nextMessages[i] = updated;
      body.messages = nextMessages;
    }
    break;
  }

  // Inject cache_control on the last tool definition
  const tools = body.tools as Array<Record<string, unknown>> | undefined;
  if (tools && tools.length > 0) {
    const nextTools = [...tools];
    const lastIdx = nextTools.length - 1;
    nextTools[lastIdx] = { ...nextTools[lastIdx], cache_control: CACHE_CONTROL };
    body.tools = nextTools;
  }
}

export function injectOpenAiMessageCacheControl(body: Record<string, unknown>): void {
  injectOpenRouterCacheControl(body, 'message');
}
