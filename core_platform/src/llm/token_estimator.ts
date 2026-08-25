import type { ChatMessage } from './types.js';

const CHARS_PER_TOKEN = 4;
const PER_MESSAGE_OVERHEAD_TOKENS = 4;

export function estimateTokens(input: string | ChatMessage[]): number {
  if (typeof input === 'string') {
    return Math.ceil(input.length / CHARS_PER_TOKEN);
  }
  let total = 0;
  for (const message of input) {
    total += PER_MESSAGE_OVERHEAD_TOKENS + Math.ceil((message.content?.length ?? 0) / CHARS_PER_TOKEN);
  }
  return total;
}
