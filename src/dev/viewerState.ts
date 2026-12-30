import { create } from 'zustand'

export type Viewer = { kind: 'scratch' | 'data' } | { kind: 'log'; root: string; rel: string }
export const useViewer = create<{ current: Viewer | null }>(() => ({ current: null }))
export function showViewer(current: Viewer | null) {
  useViewer.setState({ current })
}
