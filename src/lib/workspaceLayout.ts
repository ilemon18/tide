import { useLayoutEffect, useRef, useState } from 'react'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi, type ActivityView } from '../store/ui'

const KEY = 'tide.workspace.layouts.v1'
type Layout = {
  sidebarWidth: number
  sidebarVisible: boolean
  panelHeight: number
  historyWidth: number
  activity: ActivityView
  splitRatio?: number
}

function entries(): [string, Layout][] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(rows) ? rows.filter(row => Array.isArray(row) && typeof row[0] === 'string' && row[1]) : []
  } catch { return [] }
}

export function saveLayout(root: string, layout: Layout) {
  const next = entries().filter(([id]) => id !== root).slice(-31)
  next.push([root, layout])
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* storage unavailable */ }
}

export function readLayout(root: string, fallback: Layout): Layout {
  const item = entries().find(([id]) => id === root)?.[1]
  if (!item) return { ...fallback }
  const size = (n: number, min: number, max: number, initial: number) =>
    Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : initial
  return {
    sidebarWidth: size(item.sidebarWidth, 180, 560, fallback.sidebarWidth),
    sidebarVisible: typeof item.sidebarVisible === 'boolean' ? item.sidebarVisible : fallback.sidebarVisible,
    panelHeight: size(item.panelHeight, 120, 8192, fallback.panelHeight),
    historyWidth: size(item.historyWidth, 300, 640, fallback.historyWidth),
    activity: ['explorer', 'git', 'search', 'structure'].includes(item.activity) ? item.activity : 'explorer',
    splitRatio: Number.isFinite(item.splitRatio) ? item.splitRatio : undefined,
  }
}

export function useWorkspaceLayout(root: string | null) {
  const [historyWidth, setHistoryWidth] = useState(380)
  const baseline = useRef<Layout | null>(null)
  const resizeHistory = useRef<(width: number) => void>(() => {})
  useLayoutEffect(() => {
    if (!root) return
    const settings = useSettings.getState()
    const { sidebarWidth, sidebarVisible, panelHeight } = settings
    baseline.current ??= { sidebarWidth, sidebarVisible, panelHeight, historyWidth: 380, activity: 'explorer' }
    const layout = readLayout(root, baseline.current)
    if ((layout.activity === 'git' && (settings.gitEnabled === false || !settings.activityBarGitVisible)) ||
        (layout.activity === 'structure' && !settings.activityBarStructureVisible)) layout.activity = 'explorer'
    if (sidebarWidth !== layout.sidebarWidth || sidebarVisible !== layout.sidebarVisible || panelHeight !== layout.panelHeight) {
      useSettings.setState({ sidebarWidth: layout.sidebarWidth, sidebarVisible: layout.sidebarVisible, panelHeight: layout.panelHeight })
    }
    if (useUi.getState().activityView !== layout.activity) useUi.getState().setActivityView(layout.activity)
    setHistoryWidth(layout.historyWidth)
    const restoreSplit = () => {
      const tabs = useTabs.getState()
      if (layout.splitRatio !== undefined && layout.splitRatio !== tabs.splitRatio) tabs.setSplitRatio(layout.splitRatio)
    }
    if (useTabs.getState().splitOrientation) restoreSplit()

    let timer: ReturnType<typeof setTimeout> | undefined
    const flush = () => {
      if (timer === undefined) return
      clearTimeout(timer)
      timer = undefined
      saveLayout(root, layout)
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(flush, 200)
    }
    resizeHistory.current = width => {
      if (layout.historyWidth === width) return
      layout.historyWidth = width
      schedule()
    }
    const settingsOff = useSettings.subscribe(s => {
      if (s.sidebarWidth === layout.sidebarWidth && s.sidebarVisible === layout.sidebarVisible &&
          s.panelHeight === layout.panelHeight) return
      layout.sidebarWidth = s.sidebarWidth
      layout.sidebarVisible = s.sidebarVisible
      layout.panelHeight = s.panelHeight
      schedule()
    })
    const uiOff = useUi.subscribe(s => {
      if (s.activityView === layout.activity) return
      layout.activity = s.activityView
      schedule()
    })
    const tabsOff = useTabs.subscribe((s, previous) => {
      if (!s.splitOrientation) return
      if (!previous.splitOrientation && layout.splitRatio !== undefined) return restoreSplit()
      if (previous.splitOrientation && s.splitRatio === previous.splitRatio) return
      layout.splitRatio = s.splitRatio
      schedule()
    })
    schedule()
    window.addEventListener('pagehide', flush)
    return () => {
      settingsOff()
      uiOff()
      tabsOff()
      window.removeEventListener('pagehide', flush)
      flush()
      resizeHistory.current = () => {}
    }
  }, [root])
  useLayoutEffect(() => { resizeHistory.current(historyWidth) }, [historyWidth])
  return [historyWidth, setHistoryWidth] as const
}
