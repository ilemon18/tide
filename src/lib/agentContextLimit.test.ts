import { expect, it } from 'vitest'
import { isContextFull, isContextOverflow } from './agentContextLimit'

it.each([
  // Codex app-server reports this structured info; the message carries it too
  'contextWindowExceeded',
  'ContextWindowExceeded',
  'Context window exceeded while compacting; removing oldest history item.',
  // OpenAI-shaped relays
  "This model's maximum context length is 128000 tokens.",
  'Please reduce the length of the messages.',
  // Anthropic
  'input is too long for the context window',
  'prompt is too long: 210000 tokens > 200000 maximum',
  // Generic
  'context length exceeded',
  'maximum context length is 8192 tokens',
])('recognises an exhausted context from %s', (message) => {
  expect(isContextOverflow(message)).toBe(true)
})

it.each([
  // These must never be mistaken for overflow: compacting would throw the session away for nothing
  'rate limit exceeded, retry in 30s',
  '401 Unauthorized: invalid api key',
  '503 Service Unavailable: No available channel for model deepseek-v4.1-flash',
  'ECONNRESET',
  'The request timed out',
  '',
])('leaves an unrelated failure alone: %s', (message) => {
  expect(isContextOverflow(message)).toBe(false)
})

it('treats a missing message as no overflow', () => {
  expect(isContextOverflow(undefined)).toBe(false)
  expect(isContextOverflow(null)).toBe(false)
})

it('reads a measured full window as full, before anything has failed', () => {
  // The screenshot case: 333.3k used of a 200k window, reply still delivered, nothing broken yet
  expect(isContextFull({ contextTokens: 333_300, contextWindow: 200_000 })).toBe(true)
  expect(isContextFull({ contextTokens: 200_000, contextWindow: 200_000 })).toBe(true)
  // Still room: no banner, the chat is healthy
  expect(isContextFull({ contextTokens: 174_300, contextWindow: 200_000 })).toBe(false)
})

it('never guesses a full window from a missing or unusable measurement', () => {
  // A window without a token count says nothing; an unknown window must not be assumed full, or a
  // rate-limited turn would look like exhaustion.
  expect(isContextFull({ contextWindow: 200_000 })).toBe(false)
  expect(isContextFull({ contextTokens: 300_000 })).toBe(false)
  expect(isContextFull({ contextTokens: 0, contextWindow: 200_000 })).toBe(false)
  expect(isContextFull({ contextTokens: 300_000, contextWindow: 0 })).toBe(false)
  expect(isContextFull({ contextTokens: Number.NaN, contextWindow: 200_000 })).toBe(false)
  expect(isContextFull(undefined)).toBe(false)
})
