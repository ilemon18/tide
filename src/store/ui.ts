import { create } from 'zustand'
import { DEFAULT_SETTINGS_SECTION, type SettingsSectionId } from '../lib/settingsSections'

export type ToastKind = 'info' | 'warning' | 'error' | 'success'
export type Toast = { id: number; text: string; kind: ToastKind; action?: { label: string; run: () => void } }
export type NotificationEntry = Pick<Toast, 'id' | 'text' | 'kind'> & {
  at: number
  count: number
  retry?: () => boolean
}
export type GitFailure = { message: string; root: string; operation: string; command: string; exitCode: string; truncated: boolean }
export type ProjectTool = {root:string} & (
  {mode:'history'; rel:string} | {mode:'services'} | {mode:'inspect' | 'variants'; chatId:string; prompt?:string}
)
export type OverlayKind = 'projectTool' | 'quickopen' | 'everywhere' | 'commands' | 'projects' | 'favorites' | 'notifications' | null

export type ConfirmRequest = {
  title: string
  message: string
  confirmText?: string
  danger?: boolean
  /** Choosing Compare cancels this save before opening the conflict dialog. */
  compareTabId?: string
  /** Enter confirms this dialog unless focus is on its cancel button. Reserved for destructive history actions. */
  confirmOnEnter?: boolean
  resolve: (ok: boolean) => void
}

export type UnsavedChoice = 'save' | 'discard' | 'cancel'

export type UnsavedRequest = {
  title: string
  message: string
  resolve: (choice: UnsavedChoice) => void
}

export type PromptRequest = {
  title: string
  message?: string
  value?: string
  placeholder?: string
  confirmText?: string
  resolve: (value: string | null) => void
}

export type ActivityView = 'explorer' | 'search' | 'git' | 'structure'

type UiStore = {
  historyOpen: boolean
  historyTasks: boolean
  openTaskHistory: () => void
  historyEpoch: number
  openHistory: () => void
  closeHistory: () => void
  historySearchFocus: number
  focusHistorySearch: () => void
  activityView: ActivityView
  setActivityView: (view: ActivityView) => void

  notificationsEnabled: boolean
  setNotificationsEnabled: (enabled: boolean) => void
  notifications: NotificationEntry[]
  clearNotifications: () => void
  toasts: Toast[]
  toast: (text: string, kind?: ToastKind, action?: Toast['action'], retry?: () => boolean) => void
  dismissToast: (id: number) => void
  pauseToast: (id: number) => void
  resumeToast: (id: number) => void
  gitFailure: GitFailure | null
  showGitFailure: (failure: GitFailure) => void
  closeGitFailure: () => void

  projectTool?: ProjectTool
  openProjectTool: (tool: ProjectTool) => void
  overlay: OverlayKind
  setOverlay: (o: OverlayKind) => void

  /** Which settings tab section is active (kept across close/reopen and status-bar deep links) */
  settingsSection: SettingsSectionId
  setSettingsSection: (section: SettingsSectionId) => void
  /** Prefill for the quick open panel (⌃G starts with `:` for go-to-line) */
  quickOpenSeed: string
  openQuickOpen: (seed?: string) => void

  themeMenu: { left: number; bottom: number; maxHeight: number } | null
  openThemeMenu: (anchor: { left: number; bottom: number; maxHeight: number }) => void
  closeThemeMenu: () => void

  /** Status bar branch dropdown: centered popup, only needs the target workspace */
  branchMenu: { root: string; localOnly?: boolean } | null
  openBranchMenu: (anchor: { root: string; localOnly?: boolean }) => void
  closeBranchMenu: () => void

  confirmReq: ConfirmRequest | null
  diskCompareId: string | null
  compareDisk: (id: string | null) => void
  confirm: (opts: Omit<ConfirmRequest, 'resolve'>) => Promise<boolean>
  answerConfirm: (ok: boolean) => void

  unsavedReq: UnsavedRequest | null
  confirmUnsaved: (opts: Omit<UnsavedRequest, 'resolve'>) => Promise<UnsavedChoice>
  answerUnsaved: (choice: UnsavedChoice) => void

  promptReq: PromptRequest | null
  askText: (opts: Omit<PromptRequest, 'resolve'>) => Promise<string | null>
  answerPrompt: (value: string | null) => void
}

let nextToastId = 1
const toastTimers = new Map<
  number,
  { timer: ReturnType<typeof setTimeout> | null; remaining: number; startedAt: number }
>()

export const useUi = create<UiStore>((set, get) => ({
  historyOpen: false,
  historyTasks: false,
  openTaskHistory: () => set({ historyOpen: true, historyTasks: true, historyEpoch: get().historyEpoch + 1,
    overlay: null, themeMenu: null, branchMenu: null }),
  historyEpoch: 0,
  openHistory: () => {
    if (get().historyOpen) {
      set({ overlay: null, themeMenu: null, branchMenu: null })
      return
    }
    set({ historyOpen: true, historyEpoch: get().historyEpoch + 1, overlay: null, themeMenu: null, branchMenu: null })
  },
  closeHistory: () => {
    if (!get().historyOpen) return
    set({ historyOpen: false, historyTasks: false, historyEpoch: get().historyEpoch + 1, overlay: null, themeMenu: null, branchMenu: null })
  },
  historySearchFocus: 0,
  focusHistorySearch: () => set({ historySearchFocus: get().historySearchFocus + 1 }),
  activityView: 'explorer',
  setActivityView: (activityView) => set({ activityView }),

  notificationsEnabled: true,
  setNotificationsEnabled: enabled => set(state => ({
    notificationsEnabled: enabled,
    notifications: enabled ? state.notifications : [],
    overlay: !enabled && state.overlay === 'notifications' ? null : state.overlay,
  })),
  notifications: [],
  clearNotifications: () => set({ notifications: [] }),
  toasts: [],
  toast: (text, kind = 'info', action, retry) => {
    const id = nextToastId++
    const duration = action || kind === 'error' ? 6000 : 3000
    // Retain only explicit, guarded retries. A toast action may own a transient draft.
    const detail = text.length > 4096 ? text.slice(0, 4095) + '…' : text
    const rows = get().notifications
    const previous = rows.find(row => row.text === detail && row.kind === kind)
    const entry = { id, kind, text: detail, at: Date.now(), count: (previous?.count ?? 0) + 1, retry }
    set({ toasts: [...get().toasts, { id, text, kind, action }],
      notifications: get().notificationsEnabled ? [entry, ...rows.filter(row => row !== previous).slice(0, 49)] : rows })
    const timer = setTimeout(() => get().dismissToast(id), duration)
    toastTimers.set(id, { timer, remaining: duration, startedAt: Date.now() })
  },
  dismissToast: (id) => {
    const entry = toastTimers.get(id)
    if (entry?.timer) clearTimeout(entry.timer)
    toastTimers.delete(id)
    set({ toasts: get().toasts.filter((t) => t.id !== id) })
  },
  pauseToast: (id) => {
    const entry = toastTimers.get(id)
    if (!entry || !entry.timer) return
    clearTimeout(entry.timer)
    entry.timer = null
    entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt))
  },
  resumeToast: (id) => {
    const entry = toastTimers.get(id)
    if (!entry || entry.timer) return
    if (!get().toasts.some((t) => t.id === id)) {
      toastTimers.delete(id)
      return
    }
    entry.startedAt = Date.now()
    entry.timer = setTimeout(() => get().dismissToast(id), Math.max(400, entry.remaining))
  },
  gitFailure: null,
  showGitFailure: (gitFailure) => set({ gitFailure }),
  closeGitFailure: () => set({ gitFailure: null }),

  openProjectTool: projectTool => set({projectTool,overlay:'projectTool'}),
  overlay: null,
  setOverlay: (overlay) => {
    if (overlay !== 'notifications' || get().notificationsEnabled) {
      set({ overlay, ...(overlay !== 'projectTool' && get().projectTool ? { projectTool: undefined } : {}) })
    }
  },

  settingsSection: DEFAULT_SETTINGS_SECTION,
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  quickOpenSeed: '',
  openQuickOpen: (seed = '') => set({ quickOpenSeed: seed, overlay: 'quickopen' }),

  themeMenu: null,
  openThemeMenu: (anchor) => set({ themeMenu: anchor }),
  closeThemeMenu: () => set({ themeMenu: null }),

  branchMenu: null,
  openBranchMenu: (anchor) => set({ branchMenu: anchor }),
  closeBranchMenu: () => set({ branchMenu: null }),

  confirmReq: null,
  diskCompareId: null,
  compareDisk: diskCompareId => set({ diskCompareId }),
  confirm: (opts) =>
    new Promise<boolean>((resolve) => {
      set({ confirmReq: { ...opts, resolve } })
    }),
  answerConfirm: (ok) => {
    const req = get().confirmReq
    set({ confirmReq: null })
    req?.resolve(ok)
  },

  unsavedReq: null,
  confirmUnsaved: (opts) =>
    new Promise<UnsavedChoice>((resolve) => {
      set({ unsavedReq: { ...opts, resolve } })
    }),
  answerUnsaved: (choice) => {
    const req = get().unsavedReq
    set({ unsavedReq: null })
    req?.resolve(choice)
  },

  promptReq: null,
  askText: (opts) =>
    new Promise<string | null>((resolve) => {
      set({ promptReq: { ...opts, resolve } })
    }),
  answerPrompt: (value) => {
    const req = get().promptReq
    set({ promptReq: null })
    req?.resolve(value)
  },
}))
