import { create } from 'zustand'
import { api, errorText } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { checkResult, verificationOptions, verificationStatus,
  type VerificationBatch, type VerificationTarget, type VerificationItem } from '../lib/agentVerification'
import type { ProjectScript } from '../lib/terminalTools'

type State = { batches: Record<string, VerificationBatch> }
export const useVerification = create<State>(() => ({ batches: {} }))

function update(batch: VerificationBatch, patch: Partial<VerificationBatch>) {
  const batches = useVerification.getState().batches
  if (batches[batch.chatId]?.id !== batch.id) return
  useVerification.setState({ batches: { ...batches, [batch.chatId]: { ...batches[batch.chatId], ...patch } } })
}

function active(batch: VerificationBatch) {
  return verificationStatus(batch) === 'running'
}

export function invalidateVerifications(root: string) {
  for (const batch of Object.values(useVerification.getState().batches)) {
    if (batch.root === root && !batch.stale) update(batch, { stale: true })
  }
}

const executionId = (batch: VerificationBatch, index: number) => batch.id + '-' + index

async function stopProcess(id: string) {
  // Stop can arrive before the async native command has registered its process.
  for (const delay of [0, 100, 300, 600]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (await api.agentVerifyStop(id).catch(() => false)) return
  }
}

export function stopVerification(chatId: string) {
  const batch = useVerification.getState().batches[chatId]
  if (!batch || batch.stopping || !active(batch)) return
  update(batch, { stopping: true })
  const index = batch.items.findIndex(item => item.status === 'running')
  if (index >= 0) void stopProcess(executionId(batch, index))
}

/** Do not persist logs or keep a command alive after its chat tab closes. */
export function reconcileVerifications(tabs: readonly { root: string; id: string; dirty: boolean }[]) {
  const batches = Object.values(useVerification.getState().batches)
  if (!batches.length) return
  const open = new Map<string, string>()
  const dirtyRoots = new Set<string>()
  for (const tab of tabs) {
    if (tab.dirty) dirtyRoots.add(tab.root)
    if (tab.id.startsWith('chat:')) open.set(tab.id.slice(5), tab.root)
  }
  for (const batch of batches) {
    if (open.get(batch.chatId) !== batch.root) {
      stopVerification(batch.chatId)
      const next = { ...useVerification.getState().batches }
      delete next[batch.chatId]
      useVerification.setState({ batches: next })
    } else if (!batch.stale && dirtyRoots.has(batch.root)) {
      update(batch, { stale: true })
    }
  }
}

/** One confirmed batch per window. Each child has its own exit status and bounded diagnostic tail. */
export async function runVerifications(target: VerificationTarget, scripts: ProjectScript[], stillCurrent: () => boolean) {
  const previous = Object.values(useVerification.getState().batches)
  if (previous.some(active) || !scripts.length || scripts.length > budget.verificationCommands() || !stillCurrent()) return
  const batch: VerificationBatch = {
    ...target, id: crypto.randomUUID(), stale: false, stopping: false,
    items: scripts.map(({ command }) => ({ command, status: 'queued' })),
  }
  // Keep the last outcome per earlier turn only while its chat's batch is resident.
  const prior = previous.find(row => row.chatId === target.chatId && row.root === target.root)
  if (prior) {
    const record = { messageId: prior.messageId, stale: prior.stale,
      items: prior.items.map(({ command, status }) => ({ command, status })) }
    batch.history = [record, ...(prior.history ?? [])].filter(row => row.messageId !== target.messageId)
      .slice(0, budget.verificationHistory())
  }
  const recent = previous.filter(row => row.chatId !== target.chatId).slice(1 - budget.verificationBatches())
  useVerification.setState({ batches: Object.fromEntries([...recent, batch].map(row => [row.chatId, row])) })
  function current() {
    const latest = useVerification.getState().batches[target.chatId]
    return latest?.id === batch.id ? latest : undefined
  }
  function setItem(index: number, patch: Partial<VerificationItem>) {
    const latest = current()
    if (latest) update(latest, { items: latest.items.map((item, i) => i === index ? { ...item, ...patch } : item) })
  }
  try {
    for (const [index, script] of scripts.entries()) {
      const before = current()
      if (!before || before.stopping || before.stale || !stillCurrent()) break
      // A previous script or an external edit may have changed what the user saw before confirming.
      const options = await verificationOptions(target.root, api)
      const latest = current()
      if (!latest || latest.stopping || latest.stale) break
      if (!stillCurrent() || !options.some(item => item.command === script.command && item.body === script.body)) {
        update(latest, { stale: true })
        break
      }
      const startedAt = Date.now()
      setItem(index, { status: 'running', startedAt })
      try {
        const result = await api.agentVerifyRun(target.root, executionId(batch, index), script.command)
        const status = current()?.stopping ? 'stopped' : checkResult(result)
        setItem(index, {
          status, exitCode: result.exitCode, durationMs: Date.now() - startedAt,
          output: result.output.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\0/g, ''), clipped: result.clipped,
        })
        if (status === 'stopped' || status === 'timeout') break
      } catch (error) {
        setItem(index, { status: current()?.stopping ? 'stopped' : 'unknown', output: errorText(error), durationMs: Date.now() - startedAt })
        break
      }
    }
  } finally {
    const last = current()
    if (last) update(last, {
      stale: last.stale || !stillCurrent(),
      stopping: false,
      items: last.items.map(item => item.status === 'queued' ? { ...item, status: 'stopped' } : item),
    })
  }
}
