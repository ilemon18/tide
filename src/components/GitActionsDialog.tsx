import { useEffect, useId, useMemo, useState } from 'react'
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
import { Icon } from './Icon'
import { Picker } from './Picker'
import { settingsInput, settingsPicker, Toggle } from './SettingsControls'
import { Button, IconButton } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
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
  const titleId = useId()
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
    <ModalOverlay size="wide" height="tall" labelledBy={titleId} canDismiss={!saving} dismissOnBackdrop={!saving} onClose={onClose}>
      <DialogHeader
        title={t('git.actions.title')}
        titleId={titleId}
        actions={(
          <div className="flex shrink-0 items-center gap-1 text-2xs text-muted">
            <Toggle value={showOutput} onChange={(value) => void saveShowOutput(value)} disabled={locked} ariaLabel={t('git.actions.showOutput')} role="switch" />
            <span>{t('git.actions.showOutput')}</span>
          </div>
        )}
        onClose={onClose}
        closeLabel={t('common.close')}
        closeDisabled={saving}
      />
      <DialogBody padded={false} className="flex min-h-0 flex-col">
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
            <div className="flex gap-1 p-2">
              <IconButton size="sm" label={t('git.actions.moveUp')} data-tip={t('git.actions.moveUp')} disabled={locked || selectedIndex <= 0} onClick={() => moveSelected(-1)}>
                <Icon name="arrow-up" size={13} />
              </IconButton>
              <IconButton size="sm" label={t('git.actions.moveDown')} data-tip={t('git.actions.moveDown')} disabled={locked || selectedIndex < 0 || selectedIndex >= actions.length - 1} onClick={() => moveSelected(1)}>
                <Icon name="arrow-down" size={13} />
              </IconButton>
              <IconButton
                size="sm"
                label={t('git.actions.add')}
                data-tip={t('git.actions.add')}
                disabled={locked || actions.length >= limits.limits.actions}
                onClick={() => {
                  const id = crypto.randomUUID()
                  setActions((current) => [...current, { id, name: t('git.actions.new'), command: '' }])
                  setSelected(id)
                }}
              >
                <Icon name="plus" size={13} />
              </IconButton>
              <IconButton
                size="sm"
                label={t('git.actions.remove')}
                data-tip={t('git.actions.remove')}
                disabled={locked || !action}
                onClick={() => {
                  const remaining = actions.filter((item) => item.id !== selected)
                  setActions(remaining)
                  setSelected(remaining[0]?.id ?? '')
                }}
              >
                <Icon name="minus" size={13} />
              </IconButton>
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
          <p className="shrink-0 px-5 py-1.5 text-2xs text-danger" role="alert">
            {t('git.actions.configTooLarge', {
              count: actionConfigBytes,
              max: limits.limits.configBytes,
            })}
          </p>
        ) : null}
      </DialogBody>
      <DialogFooter leading={(
        <IconButton
          label={t('git.actions.environmentVariables')}
          data-tip={t('git.actions.environmentVariables')}
          disabled={locked}
          onClick={() => setEnvironmentDialog(true)}
        >
          <Icon name="settings" size={16} />
        </IconButton>
      )}>
        <Button
          variant="secondary"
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
          {t('git.actions.run')}
        </Button>
        <Button variant="quiet" disabled={saving} onClick={onClose}>{t('common.close')}</Button>
        <Button variant="primary" loading={saving} disabled={locked || !valid || !changed} onClick={() => void persist()}>
          {t('common.save')}
        </Button>
      </DialogFooter>
      {environmentDialog ? <GitActionEnvironmentDialog root={root} onClose={() => setEnvironmentDialog(false)} /> : null}
    </ModalOverlay>
  )
}
