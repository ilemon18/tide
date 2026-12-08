import { create } from 'zustand'
import type { OutlineKind } from '../editor/outline'

/** One crumb in the title-bar symbol path. The outline tree stays in the editor cache. */
export type HoverSymbolNode = {
  id: string
  name: string
  kind: OutlineKind
  line: number
  column: number
}

export type HoverSymbol = {
  tabId: string
  groupId: string
  path: HoverSymbolNode[]
}

/** Long enough to move from the editor to the title-bar path without the crumbs disappearing. */
export const HOVER_SYMBOL_CLEAR_DELAY = 600

type HoverSymbolStore = {
  hover: HoverSymbol | null
  /** Show a new path, cancelling any pending clear. An identical path causes no store update. */
  show: (hover: HoverSymbol) => void
  /** The pointer entered the title-bar path: keep it until the pointer leaves again. */
  keep: () => void
  /** Hide after `delay` ms unless show/keep cancels it first. */
  scheduleClear: (delay?: number) => void
  /** Hide immediately (tab switch, pane switch, crumb click, editor close). */
  clear: () => void
}

let timer: ReturnType<typeof setTimeout> | null = null

function cancelClear() {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

function sameHover(a: HoverSymbol | null, b: HoverSymbol): boolean {
  if (!a || a.tabId !== b.tabId || a.groupId !== b.groupId || a.path.length !== b.path.length) {
    return false
  }
  for (let index = 0; index < a.path.length; index += 1) {
    const left = a.path[index]
    const right = b.path[index]
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.kind !== right.kind ||
      left.line !== right.line ||
      left.column !== right.column
    ) {
      return false
    }
  }
  return true
}

export const useHoverSymbol = create<HoverSymbolStore>((set, get) => ({
  hover: null,

  show: (hover) => {
    cancelClear()
    if (!sameHover(get().hover, hover)) set({ hover })
  },

  keep: cancelClear,

  scheduleClear: (delay = HOVER_SYMBOL_CLEAR_DELAY) => {
    cancelClear()
    timer = setTimeout(() => {
      timer = null
      if (get().hover !== null) set({ hover: null })
    }, delay)
  },

  clear: () => {
    cancelClear()
    if (get().hover !== null) set({ hover: null })
  },
}))
