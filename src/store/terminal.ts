import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useSettings } from './settings'
import { TerminalOutput } from '../lib/terminalOutput'
import { create } from 'zustand'
import { api, errorText } from '../lib/ipc'
import { validCommand } from '../lib/projectShortcuts'
import { activeRoot } from './workspace'
import { flushTerminalGit, forgetTerminalGit, noteTerminalOutput } from '../lib/terminalGitSync'

export type TerminalTab = {
  id: string
  /** Creation ordinal: the title is built from the current language at render time, not stored */
  ordinal: number
  pinned?: 'left' | 'right' | null
  ptyId: string | null
  exited: boolean
  /** A saved launch directory. No PTY exists until the user opens a fresh shell. */
  restored?: boolean
  /** +1 on every restart, forces TerminalView to rebuild the xterm instance */
  generation: number
  /** Explicitly launched command only. Never populated from shell input or output. */
  command?: string
  service?: boolean
  claimed?: boolean
  exitCode?: number
  port?: number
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

  open: (root?: string | null, rel?: string, command?: string, service?: boolean) => string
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
  markExited: (ptyId: string, code?: number) => void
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

/** One listener pair per window and one handler per mounted PTY. */
type PtyHandler = (data: string, acknowledge?: () => void) => void
const handlers = new Map<string, PtyHandler>()
let listenersReady: Promise<void> | undefined
let terminalCounter = 0

/**
 * Output buffered while no view owns the PTY yet (opening a batch of terminals, around restarts). In normal use
 * xterm stays mounted and this path is unused; the cap keeps a background dev server from eating memory.
 */
const backlogs = new Map<string, TerminalOutput>()
const earlyExits = new Map<string, number | undefined>()
let opening = 0

/** Output and even exit can arrive before ptyOpen returns its id. Limit orphan data to this window. */
export function beginPtyOpen() {
  opening++
  return () => {
    if (--opening) return
    earlyExits.clear()
    if (!backlogs.size) return
    const tabs = useTerminal.getState().tabs
    for (const id of backlogs.keys()) {
      if (!tabs.some(tab => tab.ptyId === id)) backlogs.delete(id)
    }
  }
}

/** Apply a smaller profile to already-buffered PTYs without waiting for more output. */
export function trimTerminalBacklogs() {
  for (const entry of backlogs.values()) entry.trim()
}

function pushBacklog(ptyId: string, data: string) {
  let entry = backlogs.get(ptyId)
  if (!entry) {
    entry = new TerminalOutput()
    backlogs.set(ptyId, entry)
  }
  entry.push(data)
  entry.trim()
}

/** Register an output handler and take back what accumulated while unmounted (caller writes backlog first) */
export function registerPtyHandler(ptyId: string, handler: PtyHandler) {
  const backlog = backlogs.get(ptyId)
  backlogs.delete(ptyId)
  if (!earlyExits.has(ptyId)) handlers.set(ptyId, handler)
  return {
    unregister: () => {
      // Delete only self: a new instance may already own this pty after a tab switch
      if (handlers.get(ptyId) === handler) handlers.delete(ptyId)
    },
    backlog: backlog?.take() ?? '',
  }
}

export let mcpOutput: ((tab:TerminalTab,data:string)=>void)|undefined
export function observeMcpOutput(fn:typeof mcpOutput){ mcpOutput=fn }
export function setupPtyEvents() {
  listenersReady ??= listenForPtyEvents().catch(error => {
    listenersReady = undefined
    throw error
  })
  return listenersReady
}

async function listenForPtyEvents() {
  const target = getCurrentWindow().label
  const unlistenData = await listen<{ id: string; data: string; checkpoint?: number }>(`pty:data:${target}`, (event) => {
    const { id, data, checkpoint } = event.payload
    const tab = useTerminal.getState().tabs.find(item => item.ptyId === id)
    if (!tab && !opening) return
    if(tab?.service && mcpOutput) mcpOutput(tab,data)
    if (tab?.service && !tab.port) {
      const port = Number(data.slice(0,4096).match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{1,5})\b/i)?.[1])
      if (port > 0 && port <= 65535) useTerminal.setState(s => ({tabs: s.tabs.map(v => v === tab ? {...v,port} : v)}))
    }
    if (data) noteTerminalOutput(id, tab?.root ?? null)
    // Write directly when a view owns it; only an unmounted view (restart / panel unmounted) buffers,
    // since the xterm instance stays alive across tab switches and must not keep a second copy
    const handler = handlers.get(id)
    const acknowledge = checkpoint === undefined ? undefined : () => {
      // A failed receipt is retried by the emitter without replaying the data.
      void api.ptyAck(id, checkpoint).catch(() => {})
    }
    if (handler) {
      if (acknowledge) handler(data, acknowledge)
      else handler(data)
    } else {
      if (data) pushBacklog(id, data)
      acknowledge?.()
    }
  }, { target })
  try {
    await listen<{ id: string; code?: number }>(`pty:exit:${target}`, (event) => {
      const { id } = event.payload
      const state = useTerminal.getState()
      const tab = state.tabs.find(item => item.ptyId === id)
      if (!tab && opening) earlyExits.set(id,event.payload.code)
      flushTerminalGit(id, tab?.root ?? null)
      handlers.delete(id)
      // Retain the last output for a remount until the tab closes.
      state.markExited(id,event.payload.code)
    }, { target })
  } catch (error) {
    unlistenData()
    throw error
  }
}

export const useTerminal = create<TerminalStore>((set, get) => ({
  tabs: [],
  activeId: null,
  visible: false,
  maximized: false,
  focusSeq: 0,
  setMaximized: (maximized) => set({ maximized }),
  requestFocus: () => set({ focusSeq: get().focusSeq + 1 }),

  open: (root, rel = '', command, service) => {
    if (useSettings.getState().terminalEnabled === false) return ''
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
      ...(targetRoot && !rel && validCommand(command) ? { command, ...(service ? {service} : {}) } : {}),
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

  setVisible: (visible) => {
    if (visible && !get().tabs.length && useSettings.getState().terminalEnabled === false) return
    set(
      visible
        ? { visible: true, focusSeq: get().focusSeq + 1 }
        : { visible: false, maximized: false },
    )
  },

  toggle: () => {
    const state = get()
    if (!state.visible) {
      if (state.tabs.length === 0) {
        state.open()
        return
      }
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
    const exitCode = earlyExits.get(ptyId)
    const exited = earlyExits.delete(ptyId)
    set({ tabs: get().tabs.map(item => item === tab ? { ...item, ptyId, exited, exitCode } : item) })
    return exited || tab.service ? undefined : tab.command
  },

  markExited: (ptyId, exitCode) => {
    const { tabs } = get()
    const target = tabs.find((t) => t.ptyId === ptyId)
    // Idempotent: PTY exit may fire several times, ignore if already marked
    if (!target || target.exited) return
    set({
      tabs: tabs.map((t) => (t.id === target.id ? { ...t, exited: true, exitCode } : t)),
    })
  },

  restart: (id) => {
    if (useSettings.getState().terminalEnabled === false) return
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
        t.id === id ? { ...t, ptyId: null, restored: false, exited: false, failed: false, command: undefined, service: undefined, claimed: undefined, exitCode: undefined, port: undefined, generation: t.generation + 1 } : t,
      ),
    })
  },

  retarget: (root) => {
    const { tabs } = get()
    if (useSettings.getState().terminalEnabled === false) {
      // Preserve the usual cleanup on project switch without starting replacement shells.
      for (const tab of tabs) if (tab.root !== root) get().close(tab.id)
      return
    }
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
        command: undefined, service: undefined, claimed: undefined, exitCode: undefined, port: undefined,
        // A new generation makes TerminalView rebuild and reopen the shell with the new root
        generation: tab.generation + 1,
        root,
        rel: '',
      }
    })
    if (changed) set({ tabs: next })
  },
}))

/** Consume a service launch once, including while a previous mount is awaiting native startup. */
export function claimService(tab: TerminalTab) {
  const live = useTerminal.getState().tabs.find(v => v.id === tab.id)
  if (!live?.service || live.claimed || !live.command || live.generation !== tab.generation || live.root !== tab.root) return false
  useTerminal.setState(s => ({tabs:s.tabs.map(v => v === live ? {...v,claimed:true} : v)}))
  return true
}
