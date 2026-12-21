import { listen } from '@tauri-apps/api/event'
import { create } from 'zustand'
import { api, errorText } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { validCommand } from '../lib/projectShortcuts'
import { useUi } from './ui'
import { activeRoot } from './workspace'
import { flushTerminalGit, forgetTerminalGit, noteTerminalOutput } from '../lib/terminalGitSync'

export type TerminalTab = {
  id: string
  /** Creation ordinal: the title is built from the current language at render time, not stored */
  ordinal: number
  pinned?: 'left' | 'right' | null
  ptyId: string | null
  exited: boolean
  /** +1 on every restart, forces TerminalView to rebuild the xterm instance */
  generation: number
  /** Explicitly launched command only. Never populated from shell input or output. */
  command?: string
  failed?: boolean
  /** Context at open time: workspace root + relative dir, used as the shell cwd */
  root: string | null
  rel: string
}

type TerminalStore = {
  tabs: TerminalTab[]
  activeId: string | null
  visible: boolean
  maximized: boolean
  /** Incremented whenever the active terminal should take focus (reopen, active-tab click, maximize). */
  focusSeq: number
  setMaximized: (maximized: boolean) => void
  requestFocus: () => void

  open: (root?: string | null, rel?: string, command?: string) => string
  reportFailure: (id: string, generation: number, failed: boolean) => void
  /** Close a terminal tab: the UI goes away, shell and its process group end with it */
  close: (id: string) => void
  /** End all terminal sessions and collapse the panel */
  closeAll: () => void
  closeMatching: (id: string, mode: 'others' | 'left' | 'right' | 'exited') => void
  pin: (id: string, side: 'left' | 'right' | null) => void
  reorder: (id: string, targetId: string, after: boolean) => void
  activate: (id: string) => void
  setVisible: (visible: boolean) => void
  toggle: () => void
  setPtyId: (tabId: string, ptyId: string) => string | undefined
  markExited: (ptyId: string) => void
  /** Reopen a PTY in the same tab after the shell exits */
  restart: (id: string) => void
  /** Switch project: repoint existing terminals to the new root (kill old shell, reopen in place) */
  retarget: (root: string | null) => void
}

/** Whether focus is inside an xterm instance (⌘W closes the terminal or the editor tab based on focus) */
export function terminalFocused(): boolean {
  const el = document.activeElement
  // Focus usually lands on the hidden textarea xterm inserts for us
  return !!el?.closest('.xterm, .xterm-helper-textarea')
}

/** PTY output dispatch: one global listen, each terminal instance registers its own handler */
const handlers = new Map<string, (data: string) => void>()
let listenersReady = false
let terminalCounter = 0

/**
 * Output buffered while no view owns the PTY yet (opening a batch of terminals, around restarts). In normal use
 * xterm stays mounted and this path is unused; the cap keeps a background dev server from eating memory.
 */
type Backlog = { chunks: string[]; size: number }
const backlogs = new Map<string, Backlog>()

function trimBacklog(entry: Backlog) {
  const limit = budget.terminalBacklogChars()
  while (entry.size > limit && entry.chunks.length > 1) {
    const head = entry.chunks.shift()
    if (!head) break
    entry.size -= head.length
  }
  if (entry.size <= limit || entry.chunks.length === 0) return
  const head = entry.chunks[0]
  let keep = head.length - (entry.size - limit)
  // Keep the retained tail on a complete UTF-16 surrogate pair.
  if (keep > 0 && keep < head.length) {
    const code = head.charCodeAt(keep)
    if (code >= 0xdc00 && code <= 0xdfff) keep -= 1
  }
  entry.chunks[0] = head.slice(Math.max(0, keep))
  entry.size = entry.chunks[0].length
}

/** Apply a smaller profile to already-buffered PTYs without waiting for more output. */
export function trimTerminalBacklogs() {
  for (const entry of backlogs.values()) trimBacklog(entry)
}

function pushBacklog(ptyId: string, data: string) {
  let entry = backlogs.get(ptyId)
  if (!entry) {
    entry = { chunks: [], size: 0 }
    backlogs.set(ptyId, entry)
  }
  entry.chunks.push(data)
  entry.size += data.length
  trimBacklog(entry)
}

/** Register an output handler and take back what accumulated while unmounted (caller writes backlog first) */
export function registerPtyHandler(ptyId: string, handler: (data: string) => void) {
  const backlog = backlogs.get(ptyId)
  backlogs.delete(ptyId)
  handlers.set(ptyId, handler)
  return {
    unregister: () => {
      // Delete only self: a new instance may already own this pty after a tab switch
      if (handlers.get(ptyId) === handler) handlers.delete(ptyId)
    },
    backlog: backlog ? backlog.chunks.join('') : '',
  }
}

export async function setupPtyEvents() {
  if (listenersReady) return
  listenersReady = true
  await listen<{ id: string; data: string }>('pty:data', (event) => {
    const { id, data } = event.payload
    noteTerminalOutput(id, ptyRoot(id))
    // Write directly when a view owns it; only an unmounted view (restart / panel unmounted) buffers,
    // since the xterm instance stays alive across tab switches and must not keep a second copy
    const handler = handlers.get(id)
    if (handler) handler(data)
    else pushBacklog(id, data)
  })
  await listen<{ id: string }>('pty:exit', (event) => {
    flushTerminalGit(event.payload.id, ptyRoot(event.payload.id))
    handlers.delete(event.payload.id)
    // Keep the last bit of output: a revived view can still see the pre-exit message,
    // freed only when the tab closes
    useTerminal.getState().markExited(event.payload.id)
  })
}

function ptyRoot(ptyId: string): string | null {
  return useTerminal.getState().tabs.find(tab => tab.ptyId === ptyId)?.root ?? null
}

export const useTerminal = create<TerminalStore>((set, get) => ({
  tabs: [],
  activeId: null,
  visible: false,
  maximized: false,
  focusSeq: 0,
  setMaximized: (maximized) => set({ maximized }),
  requestFocus: () => set({ focusSeq: get().focusSeq + 1 }),

  open: (root, rel = '', command) => {
    // No root means "open in the current project"; only an explicit null means no project
    const targetRoot = root === undefined ? (activeRoot()?.id ?? null) : root
    if (get().tabs.length === 0) terminalCounter = 0
    terminalCounter = Math.max(terminalCounter, ...get().tabs.map(tab => tab.ordinal), 0) + 1
    const id = crypto.randomUUID()
    const tab: TerminalTab = {
      id,
      ordinal: terminalCounter,
      ptyId: null,
      exited: false,
      generation: 0,
      root: targetRoot,
      rel,
      ...(targetRoot && !rel && validCommand(command) ? { command } : {}),
    }
    const tabs = [...get().tabs]
    const right = tabs.findIndex(tab => tab.pinned === 'right')
    tabs.splice(right < 0 ? tabs.length : right, 0, tab)
    set({ tabs, activeId: id, visible: true, focusSeq: get().focusSeq + 1 })
    return id
  },

  close: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    // Hide the UI first, then reap the PTY async, so the exit event does not race React unmount
    const tabs = get().tabs.filter((t) => t.id !== id)
    const activeId = get().activeId === id ? (tabs[tabs.length - 1]?.id ?? null) : get().activeId
    // Closing the last terminal collapses the panel instead of leaving an empty shell
    if (tabs.length === 0) set({ tabs, activeId: null, visible: false, maximized: false })
    else set({ tabs, activeId })

    if (tab?.ptyId) {
      forgetTerminalGit(tab.ptyId)
      handlers.delete(tab.ptyId)
      backlogs.delete(tab.ptyId)
      const ptyId = tab.ptyId
      setTimeout(() => {
        api.ptyClose(ptyId).catch((e) => console.error(errorText(e)))
      }, 0)
    }
  },

  closeAll: () => {
    const { tabs } = get()
    for (const tab of tabs) {
      if (!tab.ptyId) continue
      forgetTerminalGit(tab.ptyId)
      handlers.delete(tab.ptyId)
      backlogs.delete(tab.ptyId)
      const ptyId = tab.ptyId
      setTimeout(() => {
        api.ptyClose(ptyId).catch((e) => console.error(errorText(e)))
      }, 0)
    }
    set({ tabs: [], activeId: null, visible: false, maximized: false })
  },

  closeMatching: (id, mode) => {
    const tabs = get().tabs
    const index = tabs.findIndex(tab => tab.id === id)
    if (index < 0) return
    const targets = tabs.filter((tab, i) => !tab.pinned && (
      mode === 'others' ? tab.id !== id : mode === 'left' ? i < index :
      mode === 'right' ? i > index : tab.exited
    ))
    for (const tab of targets) get().close(tab.id)
  },

  pin: (id, side) => {
    const target = get().tabs.find(tab => tab.id === id)
    if (!target) return
    const tabs = get().tabs.filter(tab => tab.id !== id)
    const updated = { ...target, pinned: side }
    if (side === 'left') tabs.unshift(updated)
    else if (side === 'right') tabs.push(updated)
    else {
      const right = tabs.findIndex(tab => tab.pinned === 'right')
      tabs.splice(right < 0 ? tabs.length : right, 0, updated)
    }
    set({ tabs })
  },

  reorder: (id, targetId, after) => {
    if (id === targetId) return
    const source = get().tabs.find(tab => tab.id === id)
    const target = get().tabs.find(tab => tab.id === targetId)
    if (!source || !target || (source.pinned ?? null) !== (target.pinned ?? null)) return
    const tabs = get().tabs.filter(tab => tab.id !== id)
    const index = tabs.findIndex(tab => tab.id === targetId)
    tabs.splice(index + (after ? 1 : 0), 0, source)
    set({ tabs })
  },

  activate: (id) => { if (get().tabs.some(tab => tab.id === id)) set({ activeId: id }) },

  setVisible: (visible) =>
    set(
      visible
        ? { visible: true, focusSeq: get().focusSeq + 1 }
        : { visible: false, maximized: false },
    ),

  toggle: () => {
    const state = get()
    if (!state.visible) {
      if (state.tabs.length === 0) state.open()
      set({ visible: true, focusSeq: get().focusSeq + 1 })
    } else {
      // Collapsing only hides it: the shell keeps running and the xterm instance stays mounted,
      // so reopening shows the same screen (use the tab's × to end the process)
      set({ visible: false, maximized: false })
    }
  },

  reportFailure: (id, generation, failed) => {
    const tab = get().tabs.find(item => item.id === id && item.generation === generation)
    if (tab && !!tab.failed !== failed) {
      set({ tabs: get().tabs.map(item => item === tab ? { ...item, failed } : item) })
    }
  },

  setPtyId: (tabId, ptyId) => {
    const tab = get().tabs.find(item => item.id === tabId)
    if (!tab || tab.ptyId || tab.exited) return
    set({ tabs: get().tabs.map(item => item === tab ? { ...item, ptyId } : item) })
    return tab.command
  },

  markExited: (ptyId) => {
    const { tabs } = get()
    const target = tabs.find((t) => t.ptyId === ptyId)
    // Idempotent: PTY exit may fire several times, ignore if already marked
    if (!target || target.exited) return
    set({
      tabs: tabs.map((t) => (t.id === target.id ? { ...t, exited: true } : t)),
    })
  },

  restart: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.ptyId) {
      const ptyId = tab.ptyId
      forgetTerminalGit(ptyId)
      handlers.delete(ptyId)
      backlogs.delete(ptyId)
      setTimeout(() => {
        api.ptyClose(ptyId).catch((e) => console.error(errorText(e)))
      }, 0)
    }
    set({
      tabs: get().tabs.map((t) =>
        t.id === id ? { ...t, ptyId: null, exited: false, failed: false, command: undefined, generation: t.generation + 1 } : t,
      ),
    })
  },

  retarget: (root) => {
    const { tabs } = get()
    let changed = false
    const next = tabs.map((tab) => {
      if (tab.root === root && tab.rel === '') return tab
      changed = true
      if (tab.ptyId) {
        forgetTerminalGit(tab.ptyId)
        // The old shell's cwd is meaningless now, end it
        handlers.delete(tab.ptyId)
        backlogs.delete(tab.ptyId)
        const ptyId = tab.ptyId
        setTimeout(() => {
          api.ptyClose(ptyId).catch((e) => console.error(errorText(e)))
        }, 0)
      }
      return {
        ...tab,
        ptyId: null,
        exited: false,
        failed: false,
        command: undefined,
        // A new generation makes TerminalView rebuild and reopen the shell with the new root
        generation: tab.generation + 1,
        root,
        rel: '',
      }
    })
    if (changed) set({ tabs: next })
  },
}))
