import { useAgent } from '../store/agent'
import { useTabs } from '../store/tabs'
import { useVerification } from '../store/agentVerification'
import { api } from './ipc'

/** Only managed worktree windows publish. Never transfer transcripts, drafts or logs. */
export function reportVariant(root: string) {
  let last = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  function publish() {
    timer = undefined
    const chats = Object.values(useAgent.getState().chats).filter(c => c.root === root)
    const chat = chats.sort((a,b) => b.updatedAt - a.updatedAt)[0]
    const batch = chat && useVerification.getState().batches[chat.id]
    const dirty = useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty)
    const summary = {
      provider: chat?.provider ?? '', model: chat?.model ?? '', dirty,
      running: chats.some(c => c.status === 'running'),
      pending: chat?.messages.reduce((n,m) => n + (m.changes?.notes?.filter(note => !note.resolved).length ?? 0),0) ?? 0,
      checks: batch?.items.map(item => [item.command, batch.stale || dirty ? 'stale' : item.status]) ?? [],
    }
    const value = JSON.stringify(summary)
    if (last === value) return
    last = value
    void api.variantReport(root,summary).catch(() => { last = '' })
  }
  function schedule() { timer ??= setTimeout(publish,500) }
  const stop = [useAgent.subscribe(schedule),useVerification.subscribe(schedule),
    useTabs.subscribe((s,p) => { if (s.tabs !== p.tabs) schedule() })]
  publish()
  return () => {
    clearTimeout(timer)
    stop.forEach(fn => fn())
  }
}
