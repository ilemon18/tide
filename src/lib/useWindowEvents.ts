import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { refreshEditorDomLabels } from '../editor/locale'
import { onLocaleChange } from '../i18n'
import { chatTabId, useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { flushBeforeInstall, startUpdateWatcher } from '../store/update'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { openDroppedPaths } from './actions'
import { agentChatAt, setAgentDropHover } from './agentDrop'
import { flushAgentTabs } from './agentSession'
import { startConfigBackups } from './configBackup'
import { dragFrame } from './dragFrame'
import { flushEditorSession } from './editorSession'
import { errorText, type FavoriteFile, type RecentWorkspace, type Settings } from './ipc'
import { onUpdateFlush } from './update'

import {control,useMcp} from '../store/mcp'

export function useWindowEvents() {
  useEffect(()=>{
    let alive=true
    const changed=listen('mcp:changed',()=>{if(alive) void control()})
    void changed.then(()=>{if(alive) void control()}).catch(()=>{})
    return ()=>{alive=false;void changed.then(f=>f()).catch(()=>{})}
  },[])
  const running=useMcp(s=>s.status?.running)
  useEffect(()=>{
    if(!running)return
    let alive=true
    const requests=listen<import('./mcpBridge').Request>('mcp:request',event=>{
      if(alive) void import('./mcpBridge').then(m=>m.reply(event.payload))
    },{target:getCurrentWindow().label})
    return ()=>{alive=false;void requests.then(f=>f()).catch(()=>{})}
  },[running])
  // After a language switch, CodeMirror's own DOM (fold arrow titles) follows too
  useEffect(() => onLocaleChange(refreshEditorDomLabels), [])

  // A menu-bar task row points at one concrete turn. Scope the listener to this
  // window so only the native-selected owner activates the chat tab.
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    let windowLabel: string | null = null
    try {
      windowLabel = getCurrentWindow().label
    } catch {
      /* Non-Tauri environment */
    }
    void listen<{ chatId: string; root: string; title: string }>('menu-bar:open-chat', (event) => {
      const payload = event.payload
      const tabs = useTabs.getState()
      const id = chatTabId(payload.chatId)
      if (tabs.tabs.some((tab) => tab.id === id)) tabs.activate(id)
      else tabs.openChatForHistory(payload.chatId, payload.root, payload.title)
    }, windowLabel ? { target: windowLabel } : undefined).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // Drag files / folders into the window. This is the only drop signal the DOM ever sees: the native
  // handler consumes the drop before WebKit gets it, so the composer reports its zone with
  // `data-agent-drop` and the position here decides whether the drop attaches or opens a file.
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    const hover = dragFrame((position: { x: number; y: number }) => setAgentDropHover(agentChatAt(position)))
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return
        const { payload } = event
        if (payload.type === 'enter' || payload.type === 'over') {
          hover.request(payload.position)
          return
        }
        hover.cancel()
        setAgentDropHover(null)
        if (payload.type === 'leave') return
        const chatId = agentChatAt(payload.position)
        // Left in on purpose: the reported position is the one thing that differs per platform, and a
        // drop that lands in the wrong place is otherwise indistinguishable from one that never fired.
        console.debug('[Tide] native drop', {
          type: payload.type,
          position: payload.position,
          dpr: window.devicePixelRatio,
          chatId,
          paths: payload.paths,
        })
        void openDroppedPaths(payload.paths, chatId)
      })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      hover.cancel()
      setAgentDropHover(null)
      unlisten?.()
    }
  }, [])

  // Sync recent-workspace add/remove from any window to the others
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<RecentWorkspace[]>('session:recent-changed', (event) => {
      useWorkspace.setState({ recent: event.payload })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<FavoriteFile[]>('session:favorite-files-changed', (event) => {
      useWorkspace.setState({ favoriteFiles: event.payload })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => { disposed = true; unlisten?.() }
  }, [])

  // Appearance settings (theme / icon set / font size) sync across windows: this one follows immediately
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<Settings>('settings:changed', (event) => {
      useSettings.getState().applyExternal(event.payload)
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!IS_PRIMARY_WINDOW) return
    return startConfigBackups()
  }, [])

  // In-app update: release builds report the last install and run one quiet check at startup; debug
  // builds leave Settings → About as the manual entry. Only the main window starts this watcher.
  // `startUpdateWatcher` guards itself once, safe for StrictMode double mounts / HMR reloads.
  useEffect(() => {
    if (!IS_PRIMARY_WINDOW) return
    startUpdateWatcher()
  }, [])

  // Installing a new version ends the whole process: when Rust broadcasts `update:flush`,
  // every window flushes its settings / session / unsaved edits like a normal quit
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void onUpdateFlush(() => {
      // Same flush as a normal quit: settings (400ms debounced) + editor session + unsaved edits.
      // A failed settings write must not become an unhandled rejection in secondary windows.
      void flushBeforeInstall().catch(error => console.error('保存更新前数据失败', errorText(error)))
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // Settings may still be in the 400ms debounce: flush on window hide / unload, so "edit then quit" keeps config
  useEffect(() => {
    let disposed = false
    const flush = () => {
      useSettings.getState().flush()
      // Flush the editor session (open files + caret) too
      flushEditorSession()
      // Layout (roots + which folders are open): the next start paints the same tree
      useWorkspace.getState().flushSession()
      // Agent transcripts and open chat tabs
      useAgent.getState().flushChats()
      flushAgentTabs()
    }
    let unlisten: (() => void) | null = null
    void listen('app:hidden', flush)
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    window.addEventListener('beforeunload', flush)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('beforeunload', flush)
    }
  }, [])
}
