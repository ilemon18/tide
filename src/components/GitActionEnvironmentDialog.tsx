import { useEffect, useId, useState } from 'react'
import {
  api,
  errorCode,
  type GitActionEnvironmentScopeName,
  type GitActionEnvironmentVariable,
} from '../lib/ipc'
import limits from '../lib/gitActionLimits.json'
import { reportGitError } from '../lib/gitErrors'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { settingsInput } from './SettingsControls'
import { Button, IconButton } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

type DraftVariable = GitActionEnvironmentVariable & { key: string }
type Drafts = Record<GitActionEnvironmentScopeName, DraftVariable[]>

function withKeys(variables: GitActionEnvironmentVariable[]): DraftVariable[] {
  return variables.map((variable) => ({ ...variable, key: crypto.randomUUID() }))
}

function plainVariables(variables: DraftVariable[]): GitActionEnvironmentVariable[] {
  return variables.map(({ name, value }) => ({ name, value }))
}

function validVariables(variables: DraftVariable[]): boolean {
  if (variables.length > limits.limits.environmentVariables) return false
  const names = new Set<string>()
  return variables.every((variable) => {
    const name = variable.name.toLowerCase()
    if (
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable.name) ||
      new TextEncoder().encode(variable.name).length > limits.limits.environmentNameBytes ||
      new TextEncoder().encode(variable.value).length > limits.limits.environmentValueBytes ||
      variable.value.includes('\0') ||
      name === 'tide_git_action_script' ||
      names.has(name)
    )
      return false
    names.add(name)
    return true
  })
}

function hasScopeCollision(project: DraftVariable[], global: DraftVariable[]): boolean {
  return project.some((variable) => {
    const match = global.find((candidate) => candidate.name.toLowerCase() === variable.name.toLowerCase())
    return Boolean(match && match.name !== variable.name)
  })
}

export function GitActionEnvironmentDialog({
  root,
  onClose,
}: {
  root: string
  onClose: () => void
}) {
  const t = useT()
  const titleId = useId()
  const [scope, setScope] = useState<GitActionEnvironmentScopeName>('project')
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof api.gitActionEnvironments>> | null>(null)
  const [drafts, setDrafts] = useState<Drafts>({ project: [], global: [] })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const [conflict, setConflict] = useState(false)

  useEffect(() => {
    let current = true
    setLoading(true)
    setLoadFailed(false)
    void api.gitActionEnvironments(root)
      .then((config) => {
        if (!current) return
        setSaved(config)
        setDrafts({ project: withKeys(config.project.variables), global: withKeys(config.global.variables) })
      })
      .catch((error) => {
        if (!current) return
        setLoadFailed(true)
        reportGitError(error, root, t('git.actions.environmentVariables'))
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => { current = false }
  }, [root, t])

  const projectChanged = saved !== null && JSON.stringify(plainVariables(drafts.project)) !== JSON.stringify(saved.project.variables)
  const globalChanged = saved !== null && JSON.stringify(plainVariables(drafts.global)) !== JSON.stringify(saved.global.variables)
  const variables = drafts[scope]
  const changed = projectChanged || globalChanged

  const updateVariable = (key: string, field: 'name' | 'value', value: string) => {
    setInvalid(false)
    setDrafts((current) => ({
      ...current,
      [scope]: current[scope].map((variable) => variable.key === key ? { ...variable, [field]: value } : variable),
    }))
  }

  const reloadLatest = async () => {
    if (loading || saving) return
    setLoading(true)
    try {
      const latest = await api.gitActionEnvironments(root)
      setSaved(latest)
      setDrafts({ project: withKeys(latest.project.variables), global: withKeys(latest.global.variables) })
      setConflict(false)
      setInvalid(false)
    } catch (error) {
      reportGitError(error, root, t('git.actions.environmentVariables'))
    } finally {
      setLoading(false)
    }
  }

  const save = async () => {
    if (!saved || loading || saving || conflict) return
    const project = plainVariables(drafts.project)
    const global = plainVariables(drafts.global)
    const projectValid = validVariables(drafts.project)
    const globalValid = validVariables(drafts.global)
    const collision = hasScopeCollision(drafts.project, drafts.global)
    if (!projectValid || !globalValid || collision) {
      setScope(!projectValid || collision ? 'project' : 'global')
      setInvalid(true)
      return
    }
    setSaving(true)
    setInvalid(false)
    try {
      let latest = saved
      if (projectChanged) {
        latest = await api.gitSaveActionEnvironmentVariables(root, 'project', project, saved.project.revision)
        setSaved(latest)
        if (globalChanged && latest.global.revision !== saved.global.revision) {
          setConflict(true)
          return
        }
      }
      if (globalChanged) {
        latest = await api.gitSaveActionEnvironmentVariables(root, 'global', global, latest.global.revision)
        setSaved(latest)
      }
      setSaved(latest)
      onClose()
    } catch (error) {
      if (errorCode(error) === 'git.actionEnvironmentChanged') {
        setConflict(true)
        try { setSaved(await api.gitActionEnvironments(root)) }
        catch (refreshError) { reportGitError(refreshError, root, t('git.actions.environmentVariables')) }
      } else reportGitError(error, root, t('git.actions.environmentVariables'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <ModalOverlay size="standard" height="list" labelledBy={titleId} canDismiss={!saving} dismissOnBackdrop={!saving} onClose={onClose}>
      <DialogHeader
        title={t('git.actions.environmentVariables')}
        titleId={titleId}
        actions={(
          <span
            role="img"
            tabIndex={0}
            className="flex h-7 w-7 shrink-0 cursor-help items-center justify-center rounded-[var(--r-control)] text-muted hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            aria-label={t('git.actions.environmentHelpTitle')}
            data-tip={t('git.actions.environmentHelp')}
            title={t('git.actions.environmentHelp')}
          >
            <Icon name="info" size={15} />
          </span>
        )}
        onClose={onClose}
        closeLabel={t('common.close')}
        closeDisabled={saving}
      />
      <nav className="flex shrink-0 gap-1 px-5 py-2" role="group" aria-label={t('git.actions.environmentVariables')}>
        {(['project', 'global'] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={scope === item}
            disabled={loading || saving || conflict}
            className={`cursor-pointer rounded-[var(--r-control)] px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-40 ${scope === item ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-fg'}`}
            onClick={() => { setScope(item); setInvalid(false) }}
          >
            {t(item === 'project' ? 'git.actions.environmentProject' : 'git.actions.environmentGlobal')}
          </button>
        ))}
      </nav>
      <DialogBody>
        {loadFailed ? (
          <p className="text-sm text-danger" role="alert">{t('git.actions.environmentLoadFailed')}</p>
        ) : loading ? (
          <p className="text-sm text-muted">{t('git.actions.environmentLoading')}</p>
        ) : variables.length === 0 ? (
          <p className="py-5 text-center text-sm text-muted">{t('git.actions.environmentEmpty')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)_32px] gap-2 px-1 text-xs text-muted">
              <span>{t('git.actions.environmentName')}</span><span>{t('git.actions.environmentValue')}</span><span />
            </div>
            {variables.map((variable, index) => (
              <div key={variable.key} className="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)_32px] items-center gap-2">
                <input
                  className={settingsInput}
                  value={variable.name}
                  disabled={saving || conflict}
                  maxLength={limits.limits.environmentNameBytes}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label={`${t('git.actions.environmentName')} ${index + 1}`}
                  onChange={(event) => updateVariable(variable.key, 'name', event.target.value)}
                />
                <input
                  className={settingsInput}
                  value={variable.value}
                  disabled={saving || conflict}
                  maxLength={limits.limits.environmentValueBytes}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label={`${t('git.actions.environmentValue')} ${index + 1}`}
                  onChange={(event) => updateVariable(variable.key, 'value', event.target.value)}
                />
                <IconButton
                  size="sm"
                  label={t('git.actions.removeEnvironmentVariable')}
                  data-tip={t('git.actions.removeEnvironmentVariable')}
                  disabled={saving || conflict}
                  className="hover:bg-danger/10 hover:text-danger"
                  onClick={() => { setInvalid(false); setDrafts((current) => ({ ...current, [scope]: current[scope].filter((item) => item.key !== variable.key) })) }}
                >
                  <Icon name="trash" size={14} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
        {invalid ? <p className="mt-3 text-sm text-danger" role="alert">{t('git.actions.environmentInvalid')}</p> : null}
        {conflict ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-danger" role="alert">
            <span>{t('git.actions.environmentConflict')}</span>
            <Button variant="secondary" size="sm" disabled={loading || saving} onClick={() => void reloadLatest()}>
              {t('git.actions.reloadEnvironment')}
            </Button>
          </div>
        ) : null}
      </DialogBody>
      <DialogFooter leading={(
        <Button
          variant="secondary"
          size="sm"
          disabled={loading || saving || conflict || !saved || variables.length >= limits.limits.environmentVariables}
          aria-label={t('git.actions.addEnvironmentVariable')}
          data-tip={t('git.actions.addEnvironmentVariable')}
          onClick={() => { setInvalid(false); setDrafts((current) => ({ ...current, [scope]: [...current[scope], { key: crypto.randomUUID(), name: '', value: '' }] })) }}
        >
          <Icon name="plus" size={13} />
          {t('git.actions.addEnvironmentVariable')}
        </Button>
      )}>
        <Button variant="secondary" disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" loading={saving} disabled={loading || conflict || !changed} onClick={() => void save()}>
          {t(saving ? 'git.actions.environmentSaving' : 'common.save')}
        </Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
