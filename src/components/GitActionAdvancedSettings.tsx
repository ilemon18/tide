import { Input } from './Fields'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  GitAction,
  GitActionTriggerCondition,
  GitActionTriggerConfig,
} from '../lib/ipc'
import limits from '../lib/gitActionLimits.json'
import {
  defaultGitActionTriggerCondition,
  formatGitActionTriggerBranches,
  gitActionTriggerIssue,
  gitActionTriggerSelectionCounts,
  parseGitActionTriggerBranches,
} from '../lib/gitActionTriggers'
import { useT, type MessageKey } from '../i18n'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Icon } from './Icon'
import { settingsInput, settingsPicker, Toggle } from './SettingsControls'

export type GitActionProjectOption = { root: string; id: string; label: string }
type MultiPickerOption = { id: string; label: string }

const conditionLabelKeys: Record<GitActionTriggerCondition, MessageKey> = {
  PUSH: 'git.actions.trigger.conditionPush',
  PULL: 'git.actions.trigger.conditionPull',
  FETCH: 'git.actions.trigger.conditionFetch',
}

export function GitActionAdvancedSettings({
  action,
  globalShowOutput,
  projects,
  disabled,
  triggerConflict,
  onActionChange,
}: {
  action: GitAction
  globalShowOutput: boolean
  projects: GitActionProjectOption[]
  disabled: boolean
  triggerConflict: boolean
  onActionChange: (action: GitAction) => void
}) {
  const t = useT()
  const emptyTrigger: GitActionTriggerConfig = {
    enabled: false,
    conditions: [defaultGitActionTriggerCondition],
    projects: [],
    branches: [],
    promptTimeoutSeconds: 10,
    autoRun: false,
  }
  const trigger = action.trigger ?? emptyTrigger
  const showTriggerTargets =
    trigger.enabled || trigger.projects.length > 0 || trigger.branches.length > 0
  const [secondsDraft, setSecondsDraft] = useState(String(trigger.promptTimeoutSeconds))
  const [branchesDraft, setBranchesDraft] = useState(() =>
    formatGitActionTriggerBranches(trigger.branches),
  )
  const projectOptionsWithUnknown = useMemo(() => {
    const options: MultiPickerOption[] = projects.map(({ id, label }) => ({ id, label }))
    for (const id of trigger.projects) {
      if (!options.some((option) => option.id === id))
        options.push({ id, label: t('git.actions.trigger.unknownProject') + ' ' + id.slice(-8) })
    }
    return options
  }, [projects, t, trigger.projects])
  const triggerCounts = gitActionTriggerSelectionCounts(trigger)
  const conditions = useMemo(
    () =>
      (limits.triggerConditions as GitActionTriggerCondition[]).map((condition) => ({
        id: condition,
        label: t(conditionLabelKeys[condition]),
      })),
    [t],
  )
  const effectiveShowOutput = action.showOutput ?? globalShowOutput
  const triggerIssue = gitActionTriggerIssue(trigger)
  const triggerHelp = t('git.actions.trigger.help')
  const triggerIssueText =
    triggerIssue === 'tooManyBranches'
      ? t('git.actions.trigger.tooManyBranches', {
          count: triggerCounts.branches,
          max: triggerCounts.maxBranches,
        })
      : triggerIssue === 'tooManyCombinations'
        ? t('git.actions.trigger.tooManyCombinations', {
            count: triggerCounts.combinations,
            max: triggerCounts.maxCombinations,
          })
        : triggerIssue === 'invalidBranches'
          ? t('git.actions.trigger.invalidBranches', {
              max: limits.limits.triggerBranchBytes,
            })
          : triggerIssue === 'incomplete'
            ? t('git.actions.trigger.incomplete')
            : triggerIssue === 'invalid'
              ? t('git.actions.trigger.invalid')
              : ''
  const triggerTip = [
    triggerHelp,
    triggerIssueText,
    triggerConflict ? t('git.actions.trigger.conflict') : '',
  ]
    .filter(Boolean)
    .join(' ')

  useEffect(() => {
    setSecondsDraft(String(trigger.promptTimeoutSeconds))
  }, [action.id, trigger.promptTimeoutSeconds])

  useEffect(() => {
    setBranchesDraft(formatGitActionTriggerBranches(trigger.branches))
  }, [action.id, trigger.branches])

  const updateTrigger = (patch: Partial<GitActionTriggerConfig>) =>
    onActionChange({ ...action, trigger: { ...trigger, ...patch } })
  const setPromptSeconds = (value: string, commit = false) => {
    setSecondsDraft(value)
    if (!/^\d+$/.test(value)) {
      if (commit) setSecondsDraft(String(trigger.promptTimeoutSeconds))
      return
    }
    const parsed = Number(value)
    if (
      parsed >= limits.limits.triggerPromptSecondsMin &&
      parsed <= limits.limits.triggerPromptSecondsMax
    ) {
      updateTrigger({ promptTimeoutSeconds: parsed })
    } else if (commit) {
      const bounded = Math.min(
        limits.limits.triggerPromptSecondsMax,
        Math.max(limits.limits.triggerPromptSecondsMin, parsed),
      )
      updateTrigger({ promptTimeoutSeconds: bounded })
      setSecondsDraft(String(bounded))
    }
  }

  return (
    <div className="mt-2 space-y-3 rounded-[var(--r-popup)] border border-line-soft bg-bg/30 p-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
          <span className="min-w-0 text-xs text-fg">{t('git.actions.showOutput')}</span>
          <span className="text-2xs text-muted">
            {action.showOutput === undefined
              ? t('git.actions.trigger.inheritedOutput')
              : t(effectiveShowOutput
                ? 'git.actions.trigger.outputShown'
                : 'git.actions.trigger.outputHidden')}
          </span>
          {action.showOutput !== undefined ? (
            <button
              type="button"
              className="shrink-0 cursor-pointer rounded px-1.5 py-1 text-2xs text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
              disabled={disabled}
              aria-label={t('git.actions.trigger.resetOutput')}
              data-tip={t('git.actions.trigger.resetOutput')}
              onClick={() => onActionChange({ ...action, showOutput: undefined })}
            >
              {t('git.actions.trigger.resetOutput')}
            </button>
          ) : null}
        </div>
        <Toggle
          value={effectiveShowOutput}
          onChange={(showOutput) =>
            onActionChange({
              ...action,
              showOutput: showOutput === globalShowOutput ? undefined : showOutput,
            })
          }
          disabled={disabled}
          ariaLabel={t('git.actions.showOutput')}
          role="switch"
        />
      </div>

      <div className="border-t border-line-soft pt-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="min-w-0 text-xs text-fg [overflow-wrap:anywhere]">{t('git.actions.trigger.use')}</span>
            <button
              type="button"
              className={`flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded transition-colors duration-fast hover:bg-hover ${triggerConflict ? 'text-danger' : triggerIssue ? 'text-warning' : 'text-muted hover:text-accent'}`}
              aria-label={t('git.actions.trigger.helpLabel')}
              data-tip={triggerTip}
            >
              <Icon name="message-question" size={13} />
            </button>
          </div>
          <Toggle
            value={trigger.enabled}
            onChange={(enabled) => updateTrigger({ enabled })}
            disabled={disabled}
            ariaLabel={t('git.actions.trigger.use')}
            role="switch"
          />
        </div>
        {trigger.enabled || showTriggerTargets ? (
          <div className="mt-3 space-y-3">
            <label className="block min-w-0 text-xs text-muted">
              {t('git.actions.trigger.conditions')}
              <GitActionMultiPicker
                label={t('git.actions.trigger.conditions')}
                value={trigger.conditions}
                options={conditions}
                emptyLabel={t('git.actions.trigger.selectConditions')}
                emptyMenuLabel={t('git.actions.trigger.noConditions')}
                disabled={disabled}
                maxSelected={triggerCounts.maxConditions}
                onPick={(values) =>
                  updateTrigger({ conditions: values as GitActionTriggerCondition[] })
                }
              />
            </label>
            {showTriggerTargets ? (
              <>
                <label className="block min-w-0 text-xs text-muted">
                  {t('git.actions.trigger.projects')}
                  <GitActionMultiPicker
                    label={t('git.actions.trigger.projects')}
                    value={trigger.projects}
                    options={projectOptionsWithUnknown}
                    emptyLabel={t('git.actions.trigger.selectProjects')}
                    emptyMenuLabel={t('git.actions.trigger.noProjects')}
                    disabled={disabled}
                    maxSelected={triggerCounts.maxProjects}
                    searchable
                    onPick={(projects) => updateTrigger({ projects })}
                  />
                </label>
                <label className="block min-w-0 text-xs text-muted">
                  {t('git.actions.trigger.branches')}
                  <div className="mt-1 flex min-w-0 items-center gap-2">
                    <input
                      className={settingsInput + ' min-w-0 flex-1'}
                      value={branchesDraft}
                      disabled={disabled}
                      maxLength={limits.limits.triggerBranches * (limits.limits.triggerBranchBytes + 2)}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-label={t('git.actions.trigger.branches')}
                      placeholder={t('git.actions.trigger.branchPlaceholder')}
                      onChange={(event) => setBranchesDraft(event.target.value)}
                      onBlur={() => {
                        const branches = parseGitActionTriggerBranches(branchesDraft)
                        setBranchesDraft(formatGitActionTriggerBranches(branches))
                        updateTrigger({ branches })
                      }}
                    />
                    <span
                      className={`shrink-0 text-2xs ${triggerCounts.branches > triggerCounts.maxBranches ? 'text-danger' : 'text-muted'}`}
                      title={t('git.actions.trigger.branchCount', {
                        count: triggerCounts.branches,
                        max: triggerCounts.maxBranches,
                      })}
                    >
                      {triggerCounts.branches}/{triggerCounts.maxBranches}
                    </span>
                  </div>
                </label>
              </>
            ) : null}
          </div>
        ) : null}
        <div className="mt-3 flex min-h-7 min-w-0 flex-nowrap items-center gap-x-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
            <span className="text-xs text-fg">
              {t('git.actions.trigger.auto')}
            </span>
            {trigger.enabled && !trigger.autoRun ? (
              <label className="flex flex-wrap items-center gap-1.5 text-2xs text-muted">
                {t('git.actions.trigger.promptSeconds')}
                <Input
                  className="w-[88px] px-1 text-center"
                  type="number"
                  min={limits.limits.triggerPromptSecondsMin}
                  max={limits.limits.triggerPromptSecondsMax}
                  step={1}
                  value={secondsDraft}
                  disabled={disabled}
                  aria-label={t('git.actions.trigger.promptSeconds')}
                  onChange={(event) => setPromptSeconds(event.target.value)}
                  onBlur={() => setPromptSeconds(secondsDraft, true)}
                />
                <span>{t('git.actions.trigger.seconds')}</span>
              </label>
            ) : null}
          </div>
          <Toggle
            value={trigger.autoRun}
            onChange={(autoRun) => updateTrigger({ autoRun })}
            disabled={disabled || !trigger.enabled}
            ariaLabel={t('git.actions.trigger.auto')}
            role="switch"
          />
        </div>
      </div>
    </div>
  )
}

function GitActionMultiPicker({
  label,
  value,
  options,
  emptyLabel,
  emptyMenuLabel,
  disabled,
  maxSelected,
  searchable = false,
  onPick,
}: {
  label: string
  value: string[]
  options: MultiPickerOption[]
  emptyLabel: string
  emptyMenuLabel: string
  disabled: boolean
  maxSelected: number
  searchable?: boolean
  onPick: (values: string[]) => void
}) {
  const t = useT()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; width: number } | null>(null)
  const labels = value.map((id) => options.find((option) => option.id === id)?.label ?? id)
  const summary = labels.length ? labels.join(', ') : emptyLabel
  const title = `${summary} (${value.length}/${maxSelected})`
  const items: MenuItem[] = options.length
    ? options.map((option) => ({
        label: option.label,
        checked: value.includes(option.id),
        disabled: !value.includes(option.id) && value.length >= maxSelected,
        checkOnly: true,
        keepOpen: true,
        onClick: () =>
          onPick(
            value.includes(option.id)
              ? value.filter((id) => id !== option.id)
              : [...value, option.id],
          ),
      }))
    : [{ label: emptyMenuLabel, disabled: true }]

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        className={settingsPicker + ' mt-1 w-full cursor-pointer'}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        data-tip={title}
        onClick={() => {
          if (menu) {
            setMenu(null)
            return
          }
          const rect = buttonRef.current?.getBoundingClientRect()
          if (rect) setMenu({ x: rect.left, y: rect.bottom + 4, width: Math.max(220, rect.width) })
        }}
      >
        <span className="min-w-0 flex-1 truncate text-left">{summary}</span>
        <span className="ml-auto min-w-[3.5rem] shrink-0 text-right text-2xs tabular-nums text-muted">
          {value.length}/{maxSelected}
        </span>
        <Icon name="chevron-down" size={10} className="shrink-0 text-muted/70" />
      </button>
      {menu ? (
        <ContextMenu
          {...menu}
          items={items}
          onClose={() => {
            setMenu(null)
            buttonRef.current?.focus()
          }}
          anchor={buttonRef.current}
          searchLabel={searchable ? label : undefined}
          maxHeight={300}
          minWidth={menu.width}
        />
      ) : null}
    </>
  )
}
