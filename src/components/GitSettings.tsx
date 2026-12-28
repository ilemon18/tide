import { useEffect, useRef, useState } from 'react'
import { api, type GitPreferences, type GitRemote } from '../lib/ipc'
import { DEFAULT_GIT_PREFERENCES, useGit, waitForIndexQueue } from '../store/git'
import { useUi } from '../store/ui'
import { DEFAULT_GIT_LOCALE, GIT_LOCALES, GIT_LOCALE_LABELS, useT, type MessageKey } from '../i18n'
import { Card, Row, Toggle, SettingsChoices, settingsPicker, settingsInput as inputStyle } from './SettingsControls'
import { Button } from './Button'
import { SettingsPage, useSettingsFilter } from './SettingsPage'
import previewLimits from '../lib/gitPreviewLimits.json'
import { Picker } from './Picker'
import { Icon } from './Icon'
import { GitPreviewSettings } from './GitPreviewSettings'
import { reportGitError } from '../lib/gitErrors'
import { useSettings } from '../store/settings'
import { openGitGT } from '../lib/gitgt'

const fields: [keyof GitPreferences, MessageKey][] = [
  ['mergeAutoCommit', 'git.settings.mergeAutoCommit'],
  ['mergeLog', 'git.settings.mergeLog'],
  ['mergeNoFf', 'git.settings.mergeNoFf'],
  ['pullRebase', 'git.settings.pullRebase'],
  ['autoRefresh', 'git.settings.autoRefresh'],
  ['backgroundFetch', 'git.settings.backgroundFetch'],
  ['disableSubmoduleRecursion', 'git.settings.disableSubmoduleRecursion'],
]

const sections = [
  { id: 'general', labelKey: 'git.settings.general', icon: 'settings' },
  { id: 'preview', labelKey: 'git.preview.title', icon: 'eye' },
  { id: 'identity', labelKey: 'git.commitIdentity', icon: 'user' },
  { id: 'remotes', labelKey: 'git.settings.remotes', icon: 'sync' },
  { id: 'about', labelKey: 'git.settings.about', icon: 'info' },
] as const
type Section = typeof sections[number]['id']

export function GitSettings({ root, active = true }: { root: string; active?: boolean }) {
  const t = useT()
  const gitLocale = useSettings(s => s.gitLocale)
  const globalPreferences = useGit((s) => s.preferences)
  const projectPreferences = useGit(s => s.projectPreferences[root])
  const preferences = projectPreferences ?? globalPreferences
  const gitBusy = useGit((s) => s.busy) !== null
  const info = useGit(s => s.identities[root])
  const [section, setSection] = useState<Section>('general')
  const filter = useSettingsFilter()
  const previewBytes = useSettings(s => s.gitDiffPreviewBytes)
  const previewLines = useSettings(s => s.gitDiffPreviewLines)
  const [scope, setScope] = useState<'global' | 'local'>('local')
  const [useGlobal, setUseGlobal] = useState(true)
  const [name, setName] = useState(''),
    [email, setEmail] = useState('')
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [oldRemote, setOldRemote] = useState<string | null>(null)
  const [remoteName, setRemoteName] = useState(''),
    [url, setUrl] = useState('')
  const [running, setRunning] = useState(false),
    [loaded, setLoaded] = useState(false)
  const identityTouched = useRef(false)
  useEffect(() => {
    let disposed = false
    const git = useGit.getState()
    void Promise.all([
      git.loadPreferences(true),
      git.loadProjectPreferences(root, true),
      git.loadIdentity(root, true),
      api.gitRemotes(root).then(value => { if (!disposed) setRemotes(value) }),
    ])
      .catch((error) => reportGitError(error, root, t('git.settings.title')))
      .finally(() => {
        if (!disposed) setLoaded(true)
      })
    return () => {
      disposed = true
    }
  }, [root])
  useEffect(() => {
    if (identityTouched.current) return
    const identity = scope === 'global' ? info?.global : info?.effective
    setName(identity?.name ?? '')
    setEmail(identity?.email ?? '')
    setUseGlobal(info?.useGlobal ?? true)
  }, [info, scope])
  const run = async (operation: () => Promise<unknown>) => {
    const git = useGit.getState()
    if (running || git.busy) return
    git.setBusy('settings')
    setRunning(true)
    try {
      await waitForIndexQueue(root)
      await operation()
    } catch (error) {
      reportGitError(error, root, t('git.settings.title'))
    } finally {
      git.setBusy(null)
      setRunning(false)
    }
  }
  const saveRemote = () =>
    void run(async () => {
      await api.gitSetRemote(root, oldRemote, remoteName.trim(), url.trim())
      setRemotes(await api.gitRemotes(root))
      setOldRemote(null)
      setRemoteName('')
      setUrl('')
      useGit.getState().invalidateBranches(root)
      await useGit.getState().loadBranches(root, true)
    })
  // Keep per-tab form drafts alive without leaving hidden controls or picker portals mounted.
  if (!active) return null

  // Only index translated labels. Remote URLs and identity values can be sensitive.
  const search = () => {
    const entries: Record<Section, [MessageKey, boolean?][]> = {
      general: [
        ['git.language.title'],
        ['git.language.label', gitLocale !== DEFAULT_GIT_LOCALE],
        ['git.settings.projectPreferences'],
        ...fields.map(([key, label]): [MessageKey, boolean] =>
          [label, !!projectPreferences && preferences[key] !== DEFAULT_GIT_PREFERENCES[key]]),
      ],
      preview: [
        ['git.preview.size', previewBytes !== previewLimits.defaults.bytes],
        ['git.preview.lines', previewLines !== previewLimits.defaults.lines],
      ],
      identity: [['git.identityMode'], ['git.settings.useGlobal'], ['git.identityName'], ['git.identityEmail']],
      remotes: [['git.settings.remoteName'], ['git.settings.remoteUrl']],
      about: [['git.about.title']],
    }
    const words = filter.query.trim().toLocaleLowerCase().split(/\s+/)
    return sections.flatMap(({ id, labelKey }) => {
      const category = t(labelKey)
      const items: [MessageKey, boolean?][] = [[labelKey], ...entries[id]]
      return items.flatMap(([key, changed]) => {
        if (filter.modified && !changed) return []
        const label = t(key)
        const text = `${category} ${label}`.toLocaleLowerCase()
        return words.every(word => text.includes(word))
          ? [{ section: id, category, label, target: key === labelKey ? undefined : label }]
          : []
      })
    })
  }

  return (
    <SettingsPage section={section} setSection={setSection} sections={sections} filter={filter}
      hits={filter.searching ? search() : null} context={root}>
      {section === 'preview' ? <GitPreviewSettings /> : null}
      {section === 'general' ? (
        <>
          <Card title={t('git.language.title')}>
            <Row label={t('git.language.label')}>
              <Picker
                label={t('git.language.label')}
                hideLabel
                className={`${settingsPicker} w-[150px]`}
                value={gitLocale}
                onPick={locale => useSettings.getState().patch({ gitLocale: locale as (typeof GIT_LOCALES)[number] })}
                options={GIT_LOCALES.map(locale => ({ id: locale, label: GIT_LOCALE_LABELS[locale] }))}
              />
            </Row>
          </Card>
          <Card title={t('git.settings.projectPreferences')}>
            {fields.map(([key, label]) => (
              <Row key={key} label={t(label)}>
                <Toggle
                  role="switch"
                  ariaLabel={t(label)}
                  value={preferences[key]}
                  disabled={running || gitBusy || !loaded || !projectPreferences}
                  onChange={value => void run(() => useGit.getState().setProjectPreferences(root, { [key]: value }))}
                />
              </Row>
            ))}
          </Card>
        </>
      ) : null}
      {section === 'identity' ? (
        <Card>
          <Row label={t('git.identityMode')}>
            <SettingsChoices
              label={t('git.identityMode')}
              value={scope}
              onChange={(value) => {
                identityTouched.current = false
                setScope(value)
              }}
              disabled={running || gitBusy || !loaded}
              options={[
                { value: 'global', label: t('git.settings.global') },
                { value: 'local', label: t('git.settings.project') },
              ]}
            />
          </Row>
          {scope === 'local' ? (
            <Row label={t('git.settings.useGlobal')}>
              <Toggle
                role="switch"
                ariaLabel={t('git.settings.useGlobal')}
                value={useGlobal}
                disabled={running || gitBusy || !loaded}
                onChange={(value) => {
                  identityTouched.current = true
                  setUseGlobal(value)
                }}
              />
            </Row>
          ) : null}
          <div className="space-y-3 px-4 py-3">
            <label className="block text-xs text-muted">
              {t('git.identityName')}
              <input
                aria-label={t('git.identityName')} data-setting={t('git.identityName')}
                className={`${inputStyle} mt-1`}
                value={name}
                maxLength={200}
                disabled={running || gitBusy || !loaded || (scope === 'local' && useGlobal)}
                onChange={(event) => {
                  identityTouched.current = true
                  setName(event.target.value)
                }}
              />
            </label>
            <label className="block text-xs text-muted">
              {t('git.identityEmail')}
              <input
                aria-label={t('git.identityEmail')} data-setting={t('git.identityEmail')}
                className={`${inputStyle} mt-1`}
                value={email}
                type="email"
                maxLength={320}
                disabled={running || gitBusy || !loaded || (scope === 'local' && useGlobal)}
                onChange={(event) => {
                  identityTouched.current = true
                  setEmail(event.target.value)
                }}
              />
            </label>
            <div className="flex justify-end">
              <Button
                variant="primary"
                disabled={
                  running || gitBusy || !loaded ||
                  (!(scope === 'local' && useGlobal) &&
                    !(name.trim() && /^[^\s<>@]+@[^\s<>@]+$/.test(email.trim())))
                }
                onClick={() =>
                  void run(async () => {
                    await api.gitSetIdentity(
                      scope === 'local' ? root : null,
                      scope === 'local' && useGlobal,
                      scope === 'local' && useGlobal
                        ? null
                        : { name: name.trim(), email: email.trim() },
                    )
                    await useGit.getState().loadIdentity(root, true)
                  })
                }
              >
                {t('common.save')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {section === 'remotes' ? (
        <Card title={t('git.settings.projectHint')}>
          {remotes.map((remote) => (
            <Row key={remote.name} label={remote.name} hint={remote.url}>
              <div className="flex gap-1">
                <Button
                  variant="secondary"
                  disabled={running || gitBusy}
                  onClick={() => {
                    setOldRemote(remote.name)
                    setRemoteName(remote.name)
                    setUrl(remote.url)
                  }}
                >
                  {t('common.edit')}
                </Button>
                <Button
                  variant="dangerQuiet"
                  disabled={running || gitBusy}
                  onClick={() =>
                    void run(async () => {
                      if (
                        !(await useUi.getState().confirm({
                          title: t('git.settings.removeRemote'),
                          message: t('git.settings.removeRemoteConfirm', {
                            name: remote.name,
                          }),
                          danger: true,
                        }))
                      )
                        return
                      await api.gitRemoveRemote(root, remote.name)
                      setRemotes(await api.gitRemotes(root))
                      useGit.getState().invalidateBranches(root)
                    })
                  }
                >
                  {t('common.delete')}
                </Button>
              </div>
            </Row>
          ))}
          <div className="space-y-3 px-4 py-3">
            <label className="block text-xs text-muted">
              {t('git.settings.remoteName')}
              <input
                aria-label={t('git.settings.remoteName')} data-setting={t('git.settings.remoteName')}
                className={`${inputStyle} mt-1`}
                value={remoteName}
                disabled={running || gitBusy || !loaded}
                onChange={(event) => setRemoteName(event.target.value)}
              />
            </label>
            <label className="block text-xs text-muted">
              {t('git.settings.remoteUrl')}
              <input
                aria-label={t('git.settings.remoteUrl')} data-setting={t('git.settings.remoteUrl')}
                className={`${inputStyle} mt-1`}
                value={url}
                disabled={running || gitBusy || !loaded}
                onChange={(event) => setUrl(event.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              {oldRemote ? (
                <Button
                  variant="secondary"
                  disabled={running || gitBusy}
                  onClick={() => {
                    setOldRemote(null)
                    setRemoteName('')
                    setUrl('')
                  }}
                >
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button
                variant="primary"
                disabled={
                  running || gitBusy || !loaded || !remoteName.trim() || !url.trim()
                }
                onClick={saveRemote}
              >
                {t(oldRemote ? 'common.save' : 'git.settings.addRemote')}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {section === 'about' ? (
        <Card title={t('git.about.title')}>
          <div className="space-y-3 p-4">
            <p className="text-sm leading-relaxed text-muted">{t('git.about.description')}</p>
            <button
              type="button"
              onClick={() => void openGitGT()}
              className="flex items-center gap-1.5 text-sm text-accent hover:underline"
            >
              <span>{t('git.about.fullVersion')}</span>
              <Icon name="external" size={12} />
            </button>
          </div>
        </Card>
      ) : null}
    </SettingsPage>
  )
}
