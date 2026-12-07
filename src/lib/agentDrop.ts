import { create } from 'zustand'

/**
 * Native file drops never reach the DOM. With `dragDropEnabled` Tauri hands drag handling to wry,
 * which answers the OS itself (`performDragOperation` returns YES) and never forwards the drop to
 * WebKit — an `ondrop` handler inside React therefore never fires. The only signal is the
 * window-level `onDragDropEvent`, which carries a *position* rather than a resolved target, so the
 * drop zone is decided here by testing that position against the chat panel's marker.
 */

/**
 * Every reading of the reported position that could be the right one.
 *
 * The JS type labels the value `PhysicalPosition`, but the three platforms disagree: wry forwards
 * `draggingLocation` on macOS (logical points, y flipped from the window's bottom-left) and widget
 * coordinates on GTK (logical), while Windows passes `ScreenToClient` device pixels. Rather than
 * guess a unit and be wrong on two platforms, try the raw value and both scalings — a hit is
 * unambiguous, and the zone is a whole panel, so a stray hit is not a realistic risk.
 */
/**
 * The two readings of the reported position that the platforms actually produce.
 *
 * The JS type labels the value `PhysicalPosition`, but only Windows matches that: wry forwards
 * `ScreenToClient` device pixels there, while macOS (`draggingLocation`) and GTK report logical
 * points. Multiplying is not a candidate — no platform reports a value smaller than CSS pixels, and
 * a scaled-up point could land in a different panel.
 */
function candidatePoints(position: { x: number; y: number }): Array<{ x: number; y: number }> {
  const ratio = window.devicePixelRatio || 1
  if (ratio <= 1) return [position]
  return [position, { x: position.x / ratio, y: position.y / ratio }]
}

/**
 * Chat whose panel holds a native drop position; null when the drop misses every chat.
 *
 * Rectangles rather than `elementFromPoint`: the OS drag layer sits above the page while a drag is in
 * flight, and a single-point probe also has to be exactly right. A containing rectangle is what the
 * user is actually aiming at, and the panel is large enough to absorb a small unit mismatch.
 */
export function agentChatAt(position: { x: number; y: number }): string | null {
  const zones = document.querySelectorAll<HTMLElement>('[data-agent-drop]')
  if (zones.length === 0) return null
  for (const point of candidatePoints(position)) {
    for (const zone of zones) {
      const rect = zone.getBoundingClientRect()
      const inside =
        point.x >= rect.left && point.x <= rect.right &&
        point.y >= rect.top && point.y <= rect.bottom
      if (!inside) continue
      const chatId = zone.dataset.agentDrop
      if (chatId) return chatId
    }
  }
  return null
}

/** Chat whose panel sits under the cursor during a native drag; drives the drop affordance. */
export const useAgentDropHover = create<{ chatId: string | null }>(() => ({ chatId: null }))

/** `over` fires for every pointer move, so an unchanged zone must not touch the store or re-render. */
export function setAgentDropHover(chatId: string | null): void {
  if (useAgentDropHover.getState().chatId !== chatId) useAgentDropHover.setState({ chatId })
}