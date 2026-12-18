import {
  api,
  errorText,
  type GitAction,
  type GitActionEnvironmentTransfer,
  type Settings,
} from './ipc'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { updateApi } from './update'
import { t } from '../i18n'
import actionLimits from './gitActionLimits.json'
import { validateGitActions } from './gitActions'

let automaticBackupPending = false
const envelopeKeys = new Set([
  'format', 'version', 'appVersion', 'exportedAt', 'settings', 'gitActions', 'gitActionEnvironments',
])

type PortableGitActions = {
  platform: 'macos' | 'windows' | 'linux'
  actions: GitAction[]
  showOutput?: boolean
}

function currentPlatform(): PortableGitActions['platform'] {
  const platform = navigator.platform.toLowerCase()
  return platform.startsWith('win') ? 'windows' : platform.startsWith('mac') ? 'macos' : 'linux'
}

function invalidConfig(): Error {
  return new Error(t('error.config.invalidData'))
}

function portableActions(value: unknown): PortableGitActions {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidConfig()
  const raw = value as Record<string, unknown>
  if (
    !['macos', 'windows', 'linux'].includes(String(raw.platform)) ||
    !Array.isArray(raw.actions) ||
    (raw.showOutput !== undefined && typeof raw.showOutput !== 'boolean') ||
    !validateGitActions(raw.actions as GitAction[], actionLimits.limits) ||
    new TextEncoder().encode(JSON.stringify(value)).length > actionLimits.limits.configBytes
  )
    throw invalidConfig()
  return {
    platform: raw.platform as PortableGitActions['platform'],
    actions: raw.actions as GitAction[],
    ...(raw.showOutput !== undefined ? { showOutput: raw.showOutput as boolean } : {}),
  }
}

function portableActionEnvironments(value: unknown): GitActionEnvironmentTransfer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidConfig()
  const raw = value as Record<string, unknown>
  if (
    !Array.isArray(raw.global) ||
    !Array.isArray(raw.projects) ||
    raw.projects.length > actionLimits.limits.environmentProjects
  )
    throw invalidConfig()
  const readVariables = (variables: unknown): GitActionEnvironmentTransfer['global'] => {
    if (!Array.isArray(variables) || variables.length > actionLimits.limits.environmentVariables) throw invalidConfig()
    const names = new Set<string>()
    return variables.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalidConfig()
      const variable = item as Record<string, unknown>
      if (
        typeof variable.name !== 'string' ||
        typeof variable.value !== 'string' ||
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable.name) ||
        new TextEncoder().encode(variable.name).length > actionLimits.limits.environmentNameBytes ||
        new TextEncoder().encode(variable.value).length > actionLimits.limits.environmentValueBytes ||
        variable.value.includes('\0') ||
        variable.name.toLowerCase() === 'tide_git_action_script' ||
        names.has(variable.name.toLowerCase())
      )
        throw invalidConfig()
      names.add(variable.name.toLowerCase())
      return { name: variable.name, value: variable.value }
    })
  }
  const global = readVariables(raw.global)
  const keys = new Set<string>()
  const projects = raw.projects.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw invalidConfig()
    const project = entry as Record<string, unknown>
    if (
      typeof project.projectKey !== 'string' ||
      !/^(?:path|project)-[a-f0-9]{64}$/.test(project.projectKey) ||
      keys.has(project.projectKey)
    )
      throw invalidConfig()
    keys.add(project.projectKey)
    const variables = readVariables(project.variables)
    for (const variable of variables) {
      const globalMatch = global.find((item) => item.name.toLowerCase() === variable.name.toLowerCase())
      if (globalMatch && globalMatch.name !== variable.name) throw invalidConfig()
    }
    return { projectKey: project.projectKey, variables }
  })
  const transfer = { global, projects }
  if (new TextEncoder().encode(JSON.stringify(transfer)).length > actionLimits.limits.environmentConfigBytes)
    throw invalidConfig()
  return transfer
}

export function readConfigDocument(value: unknown): Settings {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(t('error.config.invalidData'))
  const document = value as Record<string, unknown>
  const wrapped = 'settings' in document || 'format' in document
  if (
    wrapped &&
    (document.format !== 'tide-config' ||
      typeof document.version !== 'number' ||
      document.version < 1 ||
      !Number.isInteger(document.version))
  )
    throw new Error(t('error.config.invalidData'))
  const settings = wrapped ? document.settings : document
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    throw new Error(t('error.config.invalidData'))
  return settings as Settings
}

export async function importConfigDocument(value: unknown) {
  const settings = readConfigDocument(value)
  const raw = value as Record<string, unknown>
  const metadata =
    raw.format === 'tide-config'
      ? {
          version: raw.version,
          extras: Object.fromEntries(Object.entries(raw).filter(([key]) => !envelopeKeys.has(key))),
        }
      : undefined
  let actionsSkipped = false
  if (raw.gitActionEnvironments !== undefined) {
    const transfer = portableActionEnvironments(raw.gitActionEnvironments)
    const revisions = await api.gitActionEnvironmentRevisions(
      transfer.projects.map((project) => project.projectKey),
    )
    await api.gitImportActionEnvironments(transfer, revisions)
  }
  if (raw.gitActions !== undefined) {
    const portable = portableActions(raw.gitActions)
    if (portable.platform === currentPlatform()) {
      const current = await api.gitActions()
      await api.gitSaveActions(
        portable.actions,
        portable.showOutput ?? current.showOutput,
        current.revision,
      )
    } else actionsSkipped = true
  }
  await useSettings
    .getState()
    .importSettings({ ...settings, ...(metadata ? { configTransferMetadata: metadata } : {}) })
  return actionsSkipped
}

export async function configDocument(now = new Date()) {
  const appVersion = await updateApi.appVersion()
  const { configTransferMetadata, ...settings } = useSettings
    .getState()
    .exportSettings() as Settings & {
    configTransferMetadata?: { version?: number; extras?: Record<string, unknown> }
  }
  const version =
    typeof configTransferMetadata?.version === 'number' &&
    Number.isInteger(configTransferMetadata.version) &&
    configTransferMetadata.version >= 1
      ? configTransferMetadata.version
      : 1
  const extras =
    configTransferMetadata?.extras &&
    typeof configTransferMetadata.extras === 'object' &&
    !Array.isArray(configTransferMetadata.extras)
      ? configTransferMetadata.extras
      : {}
  const [gitActions, gitActionEnvironments] = await Promise.all([
    api.gitActionsExport(),
    api.gitActionEnvironmentsExport(),
  ])
  return {
    ...extras,
    format: 'tide-config',
    version,
    appVersion,
    exportedAt: now.toISOString(),
    settings,
    gitActions: {
      platform: currentPlatform(),
      actions: gitActions.actions,
      showOutput: gitActions.showOutput,
    },
    gitActionEnvironments,
  }
}

/** Calendar intervals retain local time; monthly backups clamp to the last day of the next month. */
export function nextBackupAt(last: number, interval: Settings['configBackupInterval']): number {
  const date = new Date(last)
  if (interval === 'monthly') {
    const day = date.getDate()
    date.setDate(1)
    date.setMonth(date.getMonth() + 1)
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
    date.setDate(Math.min(day, end))
  } else
    date.setDate(date.getDate() + (interval === 'daily' ? 1 : interval === 'threeDays' ? 3 : 7))
  return date.getTime()
}

export async function exportConfig(automatic = false, now = new Date()): Promise<string | null> {
  await useSettings.getState().flushAsync()
  const mode = useSettings.getState().configBackupMode
  const stamp = now.toISOString().replace(/[:.]/g, '-')
  return api.configExport(
    await configDocument(now),
    automatic,
    automatic && mode === 'dated' ? `tide-config-${stamp}.json` : 'tide-config.json',
  )
}

/** One primary-window scheduler: missed backups run on launch; failed writes never advance the timestamp. */
export function startConfigBackups(): () => void {
  let stopped = false
  let failedAt = 0
  const check = async () => {
    const state = useSettings.getState()
    const now = Date.now()
    if (
      stopped ||
      automaticBackupPending ||
      !state.loaded ||
      !state.configBackupEnabled ||
      !state.configBackupFolder
    )
      return
    if (failedAt && now - failedAt < 60_000) return
    if (
      state.configBackupLastAt &&
      state.configBackupLastAt <= now &&
      now < nextBackupAt(state.configBackupLastAt, state.configBackupInterval)
    )
      return
    automaticBackupPending = true
    try {
      const path = await exportConfig(true, new Date(now))
      if (
        path &&
        useSettings.getState().configBackupFolder === state.configBackupFolder &&
        useSettings.getState().configBackupEnabled
      ) {
        useSettings.getState().patch({ configBackupLastAt: now })
        await useSettings.getState().flushAsync()
      }
    } catch (error) {
      failedAt = now
      useUi.getState().toast(t('config.backupFailed', { error: errorText(error) }), 'error')
    } finally {
      automaticBackupPending = false
    }
  }
  const unsubscribe = useSettings.subscribe((next, previous) => {
    if (
      next.loaded !== previous.loaded ||
      next.configBackupEnabled !== previous.configBackupEnabled ||
      next.configBackupFolder !== previous.configBackupFolder ||
      next.configBackupInterval !== previous.configBackupInterval
    )
      queueMicrotask(() => {
        void check()
      })
  })
  const timer = setInterval(() => {
    void check()
  }, 60_000)
  void check()
  return () => {
    stopped = true
    clearInterval(timer)
    unsubscribe()
  }
}
