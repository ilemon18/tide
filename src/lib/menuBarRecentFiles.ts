/**
 * Track recently used file tabs and push the list to the native menu-bar popup.
 *
 * The list is frontend-owned and usage-ordered: opening a file tab, switching back to an
 * already-open tab and saving all move the file to the front, so the menu's 常用文件 (frequently
 * used files) section ranks by recent use, not by first open. Virtual tabs (chat, settings,
 * welcome) and external files (no root/rel pair) are skipped. The Rust side keeps the list in
 * memory and slices the top 3 for the section in the macOS status-item menu.
 */

import { api, type AgentMenuBarRecentFile } from './ipc'

const MAX_RECENT = 8
let list: AgentMenuBarRecentFile[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null

function scheduleFlush() {
  if (flushTimer !== null) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void api.agentMenuBarRecentFiles(list.slice())
  }, 200)
}

/** Record a file tab as recently used. No-ops for empty root/rel pairs. */
export function noteRecentFile(root: string, rel: string, name: string): void {
  if (!root || !rel) return
  // Dedupe: move to front if already present
  list = [{ root, rel, name }, ...list.filter((f) => !(f.root === root && f.rel === rel))]
  if (list.length > MAX_RECENT) list = list.slice(0, MAX_RECENT)
  scheduleFlush()
}

/** Sync the full list at session restore so the menu is populated after a restart. */
export function syncRecentFiles(entries: AgentMenuBarRecentFile[]): void {
  list = entries
  void api.agentMenuBarRecentFiles(list.slice())
}
