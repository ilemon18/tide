import limits from './commitMessageLimits.json'

export const COMMIT_MESSAGE_LIMITS = limits

/** Keep a small project-specific list of unique full messages, newest first. */
export function recentCommitMessages(
  messages: readonly string[],
  limit = limits.recent,
): string[] {
  const result: string[] = []
  for (const value of messages) {
    const message = value.trim()
    if (message && !result.includes(message)) result.push(message)
    if (result.length >= limit) break
  }
  return result
}
