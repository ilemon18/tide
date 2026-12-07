/**
 * Context exhaustion, and how to get out of it.
 *
 * When a turn dies because the prompt no longer fits, the chat is not dead — but every retry sends
 * the *same* oversized prompt, so it fails identically. The only way out is a turn that does not
 * resume the full session. `/compact` already builds that: a fresh session carrying a summary. This
 * module recognises the failure and decides what Tide can offer, so the store and UI share one rule.
 */

/**
 * How the provider words "the prompt does not fit". Codex reports
 * `contextWindowExceeded`/`ContextWindowExceeded` as a structured error info; relays and Claude Code
 * report a plain message. Matching both keeps the recovery path available for third-party endpoints,
 * which is exactly where an underestimated window bites.
 */
const OVERFLOW_PATTERNS: readonly RegExp[] = [
  /context[ _-]?window[ _-]?exceeded/i,
  /context[ _-]?length[ _-]?(exceeded|limit)/i,
  /maximum context length/i,
  /context (?:window|length) (?:is )?(?:too (?:small|long)|exhausted|full)/i,
  /prompt is too long/i,
  // Codex with a relay in front of an OpenAI-shaped chat API
  /this model'?s maximum context length/i,
  /reduce the length of the messages/i,
  // Anthropic's own wording
  /input is too long for the (?:context|model)/i,
  /\btoo many tokens\b/i,
]

/**
 * Whether a failure message means the context no longer fits.
 *
 * Deliberately narrow: a rate limit or an auth error must not be mistaken for this, because the
 * offered recovery (compacting) would throw away the session for nothing.
 */
export function isContextOverflow(message: string | undefined | null): boolean {
  if (!message) return false
  return OVERFLOW_PATTERNS.some((pattern) => pattern.test(message))
}

/**
 * Whether the latest turn reported a full context *before* anything failed.
 *
 * This is the state a chat reaches while it still looks healthy: the reply arrives, the usage shows
 * 333k of a 200k window, and the next send is the one that will die. Detection here is what lets the
 * way out appear early, instead of after a failure the user has to interpret.
 *
 * Only a measured value counts — a window with no token count says nothing, and an unknown window
 * must not be guessed at, or a rate-limited turn would look like a full context.
 */
export function isContextFull(usage: { contextTokens?: number; contextWindow?: number } | undefined): boolean {
  if (!usage) return false
  const tokens = usage.contextTokens
  const window = usage.contextWindow
  if (tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) return false
  if (window === undefined || !Number.isInteger(window) || window <= 0) return false
  return tokens >= window
}