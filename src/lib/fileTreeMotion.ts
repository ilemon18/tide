import { useEffect, useState } from 'react'
import { feature } from './memoryBudget'
import { useMemoryProfile } from './useMemoryProfile'

/** Fixed row height stays untouched; motion only paints transforms and opacity over the final layout. */
export const FILE_TREE_MOTION_OPEN_MS = 170
export const FILE_TREE_MOTION_CLOSE_MS = 130
export const FILE_TREE_MOTION_EASE = 'cubic-bezier(0.2, 0, 0, 1)'

export type TreeMotionFrame = { top: number }

type FileTreeMotionHost = (run: () => void, opening: boolean) => void
let motionHost: FileTreeMotionHost | null = null

/** Let the project header share the mounted explorer's bounded visual transition. */
export function registerFileTreeMotionHost(host: FileTreeMotionHost) {
  motionHost = host
  return () => { if (motionHost === host) motionHost = null }
}

export function runFileTreeMotion(run: () => void, opening: boolean) {
  if (motionHost) motionHost(run, opening)
  else run()
}

export type TreeMotionPlan = {
  moved: { key: string; deltaY: number }[]
  entered: string[]
  exited: string[]
}

/**
 * Compare only the virtual rows that were actually on screen. Exiting entries are bounded by the
 * viewport/overscan window, so collapse never clones or walks an off-screen subtree.
 */
export function planTreeMotion(
  before: ReadonlyMap<string, TreeMotionFrame>,
  after: ReadonlyMap<string, TreeMotionFrame>,
): TreeMotionPlan {
  const plan: TreeMotionPlan = { moved: [], entered: [], exited: [] }
  for (const [key, frame] of before) {
    const next = after.get(key)
    if (!next) {
      plan.exited.push(key)
      continue
    }
    const deltaY = frame.top - next.top
    if (Math.abs(deltaY) >= 0.5) plan.moved.push({ key, deltaY })
  }
  for (const key of after.keys()) if (!before.has(key)) plan.entered.push(key)
  return plan
}

/** Motion is decorative: Tide's lightweight profile and the system preference both turn it off. */
export function useFileTreeMotion(): boolean {
  const memoryProfile = useMemoryProfile()
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    update()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update)
      return () => media.removeEventListener('change', update)
    }
    media.addListener(update)
    return () => media.removeListener(update)
  }, [])

  return memoryProfile !== 'light' && feature.fileTreeMotion() && !reduced
}
