import { create } from 'zustand'
import { api, errorText } from '../lib/ipc'
import { useUi } from './ui'

export type McpStatus = {
  config: { enabled: boolean; port: number; permissions: string[] }
  running: boolean
  failed: boolean
  roots: string[]
  allowed: string[]
  clients: Record<string, { name: string; calls: number }> | null
  history: { client: string; name: string; root: string; ms: number; time: number; failed: boolean }[] | null
}
export type Edit = { path: string; version: string; content: string }
export type Review = Edit & {
  id: string
  root: string
  session: string
  client: string
  before: string
  state: 'pending' | 'accepted' | 'rejected' | 'stale'
}
export const useMcp = create<{ status?: McpStatus; reviews: Review[] }>(() => ({ reviews: [] }))
let epoch = 0
export async function control(action = 'status', data: unknown = null) {
  const ticket = ++epoch
  try {
    const status = await api.mcpControl<McpStatus>(action, data)
    if (ticket !== epoch || !status) return
    useMcp.setState((s) => ({
      status,
      reviews: s.reviews.filter(
        (x) =>
          status.config.permissions.includes('suggest') &&
          status.clients?.[x.session] &&
          status.allowed.includes(x.root),
      ),
    }))
  } catch (e) {
    if (action !== 'status') useUi.getState().toast(errorText(e), 'error')
  }
}
