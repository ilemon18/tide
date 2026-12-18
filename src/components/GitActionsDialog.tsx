import { useEffect, useMemo, useState } from 'react'
import { api, type GitAction, type GitActionTitleColor, type GitActions } from '../lib/ipc'
import limits from '../lib/gitActionLimits.json'
import { useT } from '../i18n'
import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'
import { useUi } from '../store/ui'
import { gitActionTitleClass, validateGitActions } from '../lib/gitActions'
import {
  findGitActionTriggerConflicts,
  gitActionConfigByteLength,
} from '../lib/gitActionTriggers'
import { reportGitError } from '../lib/gitErrors'
import { blockEscapeDismissal } from './dialogBackdrop'
import { Icon } from './Icon'
import { Picker } from './Picker'
import { settingsButton, settingsInput, settingsPicker, Toggle } from './SettingsControls'
import { GitActionEnvironmentDialog } from './GitActionEnvironmentDialog'
import { GitActionAdvancedSettings, type GitActionProjectOption } from './GitActionAdvancedSettings'

export function GitActionsDialog({
  root,
  onClose,
  onSaved,
  onRun,
}: {
  root: string
  onClose: () => void
  onSaved: (config: GitActions) => void
  onRun: (
    action: GitAction,
    config: GitActions,
    saveChanges?: () => Promise<GitActions | null>,
  ) => Promise<void>
}) {
  const t = useT()
  const busy = useGit((state) => Boolean(state.busy))
  const workspaceRoots = useWorkspace((state) => state.roots)
  const projectSources = useMemo(() => {
    const sources = workspaceRoots
      .filter((item) => item.isGitRepo)
      .map((item) => ({ root: item.id, name: item.name }))
    if (!sources.some((item) => item.root === root)) {
      const name = root.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || root
      sources.push({ root, name })
    }
    return sources
  }, [root, workspaceRoots])
  const [projectOptions, setProjectOptions] = useState<GitActionProjectOption[]>([])
  const [config, setConfig] = useState<GitActions | null>(null)
  const [actions, setActions] = useState<GitAction[]>([])
  const [selected, setSelected] = useState('')
  const [showOutput, setShowOutput] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [saving, setSaving] = useState(false)
  const [environmentDialog, setEnvironmentDialog] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const action = actions.find((item) => item.id === selected)
  const locked = loading || saving || busy
  const actionConfigBytes = gitActionConfigByteLength(actions, showOutput)
  const actionConfigTooLarge = actionConfigBytes > limits.limits.configBytes
  const triggerConflicts = useMemo(() => findGitActionTriggerConflicts(actions), [actions])
  const valid = useMemo(
    () => validateGitActions(actions, limits.limits) && !actionConfigTooLarge,
    [actions, actionConfigTooLarge],
  )
  const changed = config !== null && (
    JSON.stringify(actions) !== JSON.stringify(config.actions) || showOutput !== config.showOutput
  )
  const selectedIndex = actions.findIndex((item) => item.id === selected)
  const selectedTriggerEnabled = Boolean(action?.trigger?.enabled)

  useEffect(() => {
    setAdvancedOpen(selectedTriggerEnabled)
  }, [selected, selectedTriggerEnabled])

  useEffect(() => {
    let current = true
    setLoading(true)
    setLoadFailed(false)
    void (async () => {
      const options = await Promise.all(
        projectSources.map(async ({ root: projectRoot, name }) => {
          try {
            return {
              root: projectRoot,
              id: await api.gitActionProjectKey(projectRoot),
              label: name,
            }
          } catch {
            return null
          }
        }),
      )
      if (!current) return
      const unique = new Map<string, GitActionProjectOption>()
      for (const option of options) {
        if (option && !unique.has(option.id)) unique.set(option.id, option)
      }
      setProjectOptions([...unique.values()])
      const loaded = await api.gitActions()
      if (!current) return
      setConfig(loaded)
      setActions(loaded.actions)
      setSelected(loaded.actions[0]?.id ?? '')
      setShowOutput(loaded.showOutput)
      setAdvancedOpen(Boolean(loaded.actions[0]?.trigger?.enabled))
    })()
      .catch((error) => {
        if (!current) return
        setLoadFailed(true)
        reportGitError(error, root, t('git.actions.title'))
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [projectSources, root, reload, t])

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const { confirmReq, promptReq } = useUi.getState()
      if (!confirmReq && !promptReq && !environmentDialog && saving) blockEscapeDismissal(event)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [environmentDialog, saving])

  const persist = async (nextActions = actions, nextShowOutput = showOutput): Promise<GitActions | null> => {
    if (
      !config ||
      !validateGitActions(nextActions, limits.limits) ||
      gitActionConfigByteLength(nextActions, nextShowOutput) > limits.limits.configBytes ||
      saving ||
      busy
    )
      return null
    setSaving(true)
    try {
      const saved = await api.gitSaveActions(nextActions, nextShowOutput, config.revision)
      setConfig(saved)
      onSaved(saved)
      setActions(saved.actions)
      setShowOutput(saved.showOutput)
      setSelected((current) => saved.actions.some((item) => item.id === current) ? current : saved.actions[0]?.id ?? '')
      return saved
    } catch (error) {
      reportGitError(error, root, t('git.actions.title'))
      return null
    } finally {
      setSaving(false)
    }
  }

  const saveShowOutput = async (value: boolean) => {
    if (value === showOutput || !config || locked) return
    const saved = await persist(actions, value)
    if (saved) setShowOutput(value)
  }

  const moveSelected = (direction: -1 | 1) => {
    setActions((current) => {
      const from = current.findIndex((item) => item.id === selected)
      const to = from + direction
      if (from < 0 || to < 0 || to >= current.length) return current
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  return (
    <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog>
      <section
        role="dialog"
        data-git-dialog
        aria-modal="true"
        aria-label={t('git.actions.title')}
        className="flex h-[560px] max-h-[88vh] w-[900px] max-w-full flex-col overflow-hidden rounded-popup border border-line bg-panel shadow-popup"
      >
        <header className="flex shrink-0 items-center border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate font-semibold">{t('git.actions.title')}</h2>
          <div className="ml-4 flex shrink-0 items-center gap-1 text-2xs text-muted">
            <Toggle value={showOutput} onChange={(value) => void saveShowOutput(value)} disabled={locked} ariaLabel={t('git.actions.showOutput')} role="switch" />
            <span>{t('git.actions.showOutput')}</span>
          </div>
          <button
            type="button"
            className="ml-auto shrink-0 cursor-pointer rounded p-1 hover:bg-hover disabled:cursor-not-allowed"
            disabled={saving}
            onClick={onClose}
            aria-label={t('common.close')}
            data-tip={t('common.close')}
            title={t('common.close')}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[230px] min-w-0 shrink-0 flex-col border-r border-line-soft">
            <div className="min-h-0 flex-1 overflow-auto py-1">
              {actions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`flex h-8 w-full cursor-pointer items-center px-3 text-left text-xs disabled:cursor-not-allowed ${selected === item.id ? 'bg-row-selected' : 'hover:bg-hover'}`}
                  disabled={locked}
                  onClick={() => setSelected(item.id)}
                  data-tip={item.name}
                  title={item.name}
                >
                  <span className={`truncate ${gitActionTitleClass(item.titleColor)}`}>{item.name}</span>
                </button>
              ))}
              {loadFailed ? (
                <button type="button" className="px-3 py-4 text-left text-xs text-danger hover:bg-hover" onClick={() => setReload((value) => value + 1)}>
                  {t('git.actions.loadFailed')} · {t('common.retry')}
                </button>
              ) : null}
              {!loading && !loadFailed && !actions.length ? (
                <p className="px-3 py-4 text-xs text-muted">{t('git.actions.empty')}</p>
              ) : null}
              {loading ? <p className="px-3 py-4 text-xs text-muted">{t('branch.loading')}</p> : null}
            </div>
            <div className="flex gap-1 border-t border-line p-2">
              <button type="button" className={`${settingsButton} cursor-pointer`} disabled={locked || selectedIndex <= 0} aria-label={t('git.actions.moveUp')} data-tip={t('git.actions.moveUp')} title={t('git.actions.moveUp')} onClick={() => moveSelected(-1)}>
                <Icon name="arrow-up" size={13} />
              </button>
              <button type="button" className={`${settingsButton} cursor-pointer`} disabled={locked || selectedIndex < 0 || selectedIndex >= actions.length - 1} aria-label={t('git.actions.moveDown')} data-tip={t('git.actions.moveDown')} title={t('git.actions.moveDown')} onClick={() => moveSelected(1)}>
                <Icon name="arrow-down" size={13} />
              </button>
              <button
                type="button"
                className={`${settingsButton} cursor-pointer`}
                disabled={locked || actions.length >= limits.limits.actions}
                aria-label={t('git.actions.add')}
                data-tip={t('git.actions.add')}
                title={t('git.actions.add')}
                onClick={() => {
                  const id = crypto.randomUUID()
                  setActions((current) => [...current, { id, name: t('git.actions.new'), command: '' }])
                  setSelected(id)
                }}
              >
                <Icon name="plus" size={13} />
              </button>
              <button
                type="button"
                className={`${settingsButton} cursor-pointer`}
                disabled={locked || !action}
                aria-label={t('git.actions.remove')}
                data-tip={t('git.actions.remove')}
                title={t('git.actions.remove')}
                onClick={() => {
                  const remaining = actions.filter((item) => item.id !== selected)
                  setActions(remaining)
                  setSelected(remaining[0]?.id ?? '')
                }}
              >
                <Icon name="minus" size={13} />
              </button>
            </div>
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
            {action ? (
              <>
                <label className="text-xs text-muted">
                  {t('git.actions.name')}
                  <input
                    className={`${settingsInput} mt-1`}
                    value={action.name}
                    disabled={locked}
                    maxLength={limits.limits.nameBytes}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(event) => setActions((current) => current.map((item) => item.id === selected ? { ...item, name: event.target.value } : item))}
                  />
                </label>
                <label className="text-xs text-muted">
                  {t('git.actions.titleColor')}
                  <Picker
                    label={t('git.actions.titleColor')}
                    buttonLabel={t('git.actions.titleColor')}
                    hideLabel
                    value={action.titleColor ?? 'default'}
                    options={[
                      { id: 'default', label: t('git.actions.titleColorDefault') },
                      { id: 'accent', label: t('git.actions.titleColorAccent') },
                      { id: 'success', label: t('git.actions.titleColorSuccess') },
                      { id: 'warning', label: t('git.actions.titleColorWarning') },
                      { id: 'danger', label: t('git.actions.titleColorDanger') },
                    ]}
                    onPick={(value) => setActions((current) => current.map((item) => item.id === selected ? { ...item, titleColor: value as GitActionTitleColor } : item))}
                    disabled={locked}
                    className={`${settingsPicker} mt-1 w-full cursor-pointer`}
                    valueClassName={gitActionTitleClass(action.titleColor) || 'text-fg'}
                    minMenuWidth={280}
                    maxMenuWidth={420}
                  />
                </label>
                <label className="flex shrink-0 flex-col text-xs text-muted">
                  {t('git.actions.command')}
                  <textarea
                    className={`${settingsInput.replace('h-8', 'h-[160px]')} mt-1 shrink-0 resize-none font-mono`}
                    value={action.command}
                    disabled={locked}
                    maxLength={limits.limits.commandBytes}
                    onChange={(event) => setActions((current) => current.map((item) => item.id === selected ? { ...item, command: event.target.value } : item))}
                  />
                </label>
                <div className="min-w-0">
                  <button
                    type="button"
                    className="flex h-7 w-full cursor-pointer items-center gap-1 rounded px-1 text-left text-xs text-muted hover:bg-hover hover:text-fg"
                    aria-expanded={advancedOpen}
                    disabled={locked}
                    onClick={() => setAdvancedOpen((value) => !value)}
                  >
                    <Icon name={advancedOpen ? 'chevron-down' : 'chevron-right'} size={12} />
                    <span>{t('git.actions.advanced')}</span>
                  </button>
                  {advancedOpen ? (
                    <GitActionAdvancedSettings
                      action={action}
                      globalShowOutput={showOutput}
                      projects={projectOptions}
                      disabled={locked}
                      triggerConflict={triggerConflicts.has(action.id)}
                      onActionChange={(next) =>
                        setActions((current) =>
                          current.map((item) => (item.id === selected ? next : item)),
                        )
                      }
                    />
                  ) : null}
                </div>
              </>
            ) : !loading ? (
              <div className="flex flex-1 items-center justify-center text-sm text-muted">{t('git.actions.empty')}</div>
            ) : null}
          </div>
        </div>
        {actionConfigTooLarge ? (
          <p className="shrink-0 border-t border-line-soft px-4 py-1.5 text-2xs text-danger" role="alert">
            {t('git.actions.configTooLarge', {
              count: actionConfigBytes,
              max: limits.limits.configBytes,
            })}
          </p>
        ) : null}
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
          <button
            type="button"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--r-control)] border border-line bg-panel text-muted shadow-sm hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"
            disabled={locked}
            aria-label={t('git.actions.environmentVariables')}
            data-tip={t('git.actions.environmentVariables')}
            title={t('git.actions.environmentVariables')}
            onClick={() => setEnvironmentDialog(true)}
          >
            <Icon name="settings" size={16} />
          </button>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={`${settingsButton} cursor-pointer gap-1.5`}
              disabled={locked || !valid || !action}
              aria-label={t('git.actions.run')}
              data-tip={changed ? `${t('common.save')} → ${t('git.actions.run')}` : t('git.actions.run')}
              title={changed ? `${t('common.save')} → ${t('git.actions.run')}` : t('git.actions.run')}
              onClick={() => {
                if (!action || !config) return
                void onRun(
                  action,
                  { ...config, actions, showOutput },
                  changed ? () => persist(actions, showOutput) : undefined,
                )
              }}
            >
              <Icon name="play" size={12} className="shrink-0 text-accent" />
              <span className="whitespace-nowrap">{t('git.actions.run')}</span>
            </button>
            <button type="button" className={`${settingsButton} cursor-pointer`} disabled={saving} onClick={onClose}>{t('common.close')}</button>
            <button type="button" className={`${settingsButton} git-button-primary cursor-pointer`} disabled={locked || !valid || !changed} onClick={() => void persist()}>
              {t('common.save')}
            </button>
          </div>
        </footer>
      </section>
      {environmentDialog ? <GitActionEnvironmentDialog root={root} onClose={() => setEnvironmentDialog(false)} /> : null}
    </div>
  )
}
