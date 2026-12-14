import { create } from 'zustand'
import type { OutlineKind } from '../editor/outline'

/** One crumb in the title-bar symbol path. The outline tree stays in the editor cache. */
export type CursorSymbolNode = {
  id: string
  name: string
  kind: OutlineKind
  line: number
  column: number
}

/** The symbols enclosing one pane's primary caret. Panes publish independently, so a split keeps both paths. */
export type CursorSymbol = {
  tabId: string
  path: CursorSymbolNode[]
}

type CursorSymbolStore = {
  byGroup: Partial<Record<string, CursorSymbol>>
  /** Replace one pane's path. An identical path causes no store update. */
  set: (groupId: string, symbol: CursorSymbol) => void
  /** Clear one pane, or every pane when groupId is omitted. A tabId limits the clear to that tab. */
  clear: (groupId?: string, tabId?: string) => void
}

function sameSymbol(a: CursorSymbol | undefined, b: CursorSymbol): boolean {
  if (!a || a.tabId !== b.tabId || a.path.length !== b.path.length) return false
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

export const useCursorSymbol = create<CursorSymbolStore>((set, get) => ({
  byGroup: {},

  set: (groupId, symbol) => {
    if (sameSymbol(get().byGroup[groupId], symbol)) return
    set((state) => ({ byGroup: { ...state.byGroup, [groupId]: symbol } }))
  },

  clear: (groupId, tabId) => {
    if (groupId === undefined) {
      if (Object.keys(get().byGroup).length > 0) set({ byGroup: {} })
      return
    }
    const current = get().byGroup[groupId]
    if (!current || (tabId !== undefined && current.tabId !== tabId)) return
    const byGroup = { ...get().byGroup }
    delete byGroup[groupId]
    set({ byGroup })
  },
}))
