/**
 * Small callbacks between the tab store and agent store. Without this tiny module,
 * `store/tabs` would import `store/agent` while the agent store imports `store/tabs`.
 */
export const agentBridge = {
  /** Bound by each project session so the updater does not need to import the chat store. */
  flushBeforeInstall: async (): Promise<void> => {},
  /** Recheck local recovery after any file save prompts and before starting the installer. */
  restartBlocker: (): 'work' | 'session' | null => null,
  /** A chat tab was really closed (not just removed from one pane of a split) */
  onTabClosed: (_chatId: string) => {},
  /** Close requests use this callback to protect a chat while its current turn is running. */
  isChatRunning: (_chatId: string) => false,
  /** Identity tokens for close confirmation. Empty composers and drained queues have no work. */
  unsentWork: (_chatId: string): { draft?: object; queue?: readonly object[] } | undefined => undefined,
  /** Persist the tab list immediately after a transcript has been deleted. */
  onChatDeleted: () => {},
}
