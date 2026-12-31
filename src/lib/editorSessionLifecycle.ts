import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { recoveryDocument, useTabs } from '../store/tabs'
import { useTerminal } from '../store/terminal'
import { useUi } from '../store/ui'
import { t } from '../i18n'
import { api } from './ipc'
import { agentBridge } from './agentBridge'
import { agentWorkProtected, checkpointAgentProject, restoreAgentChats, suspendAgentSession } from './agentSession'
import {
  applyProjectLayout, armEditorSession, flushEditorSession, protectEditors, restoreEditorSession,
  restoreExternalTabs, suspendEditorSession,
} from './editorSession'
import { projectSession } from './editorSessionProject'
import { selectUntitledOwner } from './untitledDrafts'

let revision = 0

/** Launch arguments and a reused window use the same root-bound restore. The saved list never grants a root. */
export async function restoreProjectSession(initial = false, external = false) {
  const request = ++revision
  const owner = useWorkspace.getState().roots[0]
  const current = () => {
    const latest = useWorkspace.getState().roots[0]
    return request === revision && latest?.id === owner?.id && latest?.lifetime === owner?.lifetime
  }
  const before = useTabs.getState()
  const session = owner ? await api.loadSession(owner.id).catch(() => undefined) : undefined
  if (!current()) return
  const layout = owner && session?.openRoot === owner.id ? session.projectLayout : undefined
  const interactive = useTabs.getState().tabs.length > 0
  if (session) await restoreEditorSession(session)
  if (!current()) return
  const state = useTabs.getState()
  const untouched = !interactive && !before.tabs.length && state.tabs.every(tab =>
    !tab.external && tab.root === owner?.id && session?.tabs?.some(item => item.rel === tab.rel)) &&
    (!session?.activeTab || !state.tabs.some(tab => tab.rel === session.activeTab && tab.id !== state.activeId))
  const previous = state.activeId
  selectUntitledOwner(owner?.id ?? null, IS_PRIMARY_WINDOW, initial && external)
  if (owner || external) state.restoreUntitledDrafts()
  if (previous && useTabs.getState().activeId !== previous) state.activate(previous)
  if (external) await restoreExternalTabs()
  if (!current()) return
  const mayFocus = untouched && !useTabs.getState().tabs.some(tab => tab.external && tab.id === useTabs.getState().activeId)
  const focusOwned = await restoreAgentChats(mayFocus)
  if (!current()) return
  if (layout && owner) applyProjectLayout(owner.id, layout, focusOwned)
  if (!initial) armEditorSession()
  return true
}

export function installProjectSession() {
  projectSession.reopen = async () => { await restoreProjectSession() }
  projectSession.prepare = async (root, dirty, hasWork, removing) => {
    const current = revision
    const documents = new Map(dirty.map(tab => [tab.id, recoveryDocument(tab.id)]))
    const snapshot = useTabs.getState()
    const original = new Set(snapshot.tabs)
    const pending = [...new Set(snapshot.tabs.filter(tab => tab.kind === 'chat').map(tab => tab.id.slice(5)))]
    // An in-flight provider can change this checkout or consume its queue during the switch.
    if (pending.some(id => agentBridge.isChatRunning(id))) {
      useUi.getState().toast(t('editor.session.running'), 'warning')
      return null
    }
    try {
      await Promise.all([flushEditorSession(), checkpointAgentProject()])
    } catch {
      useUi.getState().toast(t('agent.recovery.incomplete'), 'warning')
      return null
    }
    const matches = () => {
      const latest = useTabs.getState()
      return current === revision && useWorkspace.getState().roots[0]?.id === root &&
        latest.groups === snapshot.groups && latest.tabs.length === original.size &&
        latest.tabs.every(tab => original.has(tab)) && !pending.some(id => agentBridge.isChatRunning(id)) &&
        dirty.every(tab => recoveryDocument(tab.id) === documents.get(tab.id))
    }
    if (!matches()) {
      useUi.getState().toast(t('agent.close.changed'), 'warning')
      return null
    }
    const keepFiles = !removing && protectEditors(root, dirty)
    const keepChats = !removing && hasWork && agentWorkProtected()
    return {
      keepFiles, keepChats,
      unchanged: () => matches() && (!keepFiles || protectEditors(root, dirty)) && (!keepChats || agentWorkProtected()),
      detach: () => {
        ++revision
        suspendEditorSession(keepFiles)
        suspendAgentSession(keepChats)
        useTerminal.getState().closeAll()
      },
    }
  }
}
