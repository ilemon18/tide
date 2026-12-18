import { useEffect, useRef, useState } from 'react'
import { api, errorText, type GitIdentity, type GitPreferences, type GitRemote } from '../lib/ipc'
import { useGit, waitForIndexQueue } from '../store/git'
import { useUi } from '../store/ui'
import { GIT_LOCALES, GIT_LOCALE_LABELS, useT, type MessageKey } from '../i18n'
import { Card, Row, Toggle, SettingsChoices, settingsPicker, settingsInput as inputStyle } from './SettingsControls'
import {
  dialogDangerSecondaryButton,
  dialogFrame,
  dialogHeader,
  dialogIconButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogTitle,
} from './DialogControls'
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

function GitSettingLabel({ messageKey }: { messageKey: MessageKey }) {
  const t = useT()
  return <span>{t(messageKey)}</span>
}

export function GitSettings({ root, onClose }: { root: string | null; onClose: () => void }) {
  const t = useT()
  const gitLocale = useSettings(s => s.gitLocale)
  const globalPreferences = useGit((s) => s.preferences)
  const projectPreferences = useGit((s) => (root ? s.projectPreferences[root] : undefined))
  const preferences = projectPreferences ?? globalPreferences
  const gitBusy = useGit((s) => s.busy) !== null
  const info = useGit((s) => (root ? s.identities[root] : undefined))
  const [section, setSection] = useState<'general' | 'preview' | 'identity' | 'remotes' | 'about'>('general')
  const [globalIdentity, setGlobalIdentity] = useState<GitIdentity | null>(null)
  const [scope, setScope] = useState<'global' | 'local'>(root ? 'local' : 'global')
  const [useGlobal, setUseGlobal] = useState(true)
  const [name, setName] = useState(''),
    [email, setEmail] = useState('')
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [oldRemote, setOldRemote] = useState<string | null>(null)
  const [remoteName, setRemoteName] = useState(''),
    [url, setUrl] = useState('')
  const [running, setRunning] = useState(false),
    [loaded, setLoaded] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const identityTouched = useRef(false)
  useEffect(() => {
    let disposed = false
    const git = useGit.getState()
    void Promise.all([
      git.loadPreferences(true),
      root ? git.loadProjectPreferences(root, true) : Promise.resolve(),
      root ? git.loadIdentity(root, true) : api.gitGlobalIdentity().then(identity => { if (!disposed) setGlobalIdentity(identity) }),
      root
        ? api.gitRemotes(root).then((value) => {
            if (!disposed) setRemotes(value)
          })
        : Promise.resolve(),
    ])
      .catch((error) => reportGitError(error, root ?? '', t('git.settings.title')))
      .finally(() => {
        if (!disposed) setLoaded(true)
      })
    ref.current?.querySelector<HTMLElement>('button')?.focus()
    return () => {
      disposed = true
    }
  }, [root])
  useEffect(() => {
    if (identityTouched.current) return
    const identity = scope === 'global' ? info?.global ?? globalIdentity : info?.effective
    setName(identity?.name ?? '')
    setEmail(identity?.email ?? '')
    setUseGlobal(info?.useGlobal ?? true)
  }, [info, scope, globalIdentity])
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (useUi.getState().confirmReq || document.querySelector('[data-context-menu]')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (!running && !gitBusy && !useUi.getState().confirmReq) onClose()
      }
      if (event.key !== 'Tab') return
      const controls = [
        ...(ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled)',
        ) ?? []),
      ]
      if (!controls.length) {
        event.preventDefault()
        return
      }
      if (event.shiftKey && document.activeElement === controls[0]) {
        event.preventDefault()
        controls.at(-1)?.focus()
      } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
        event.preventDefault()
        controls[0]?.focus()
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => window.removeEventListener('keydown', keydown, true)
  }, [onClose, running, gitBusy])
  const run = async (operation: () => Promise<unknown>) => {
    const git = useGit.getState()
    if (running || git.busy) return
    git.setBusy('settings')
    setRunning(true)
    try {
      if (root) await waitForIndexQueue(root)
      await operation()
    } catch (error) {
      reportGitError(error, root ?? '', t('git.settings.title'))
    } finally {
      git.setBusy(null)
      setRunning(false)
    }
  }
  const saveRemote = () =>
    void run(async () => {
      if (!root) return
      await api.gitSetRemote(root, oldRemote, remoteName.trim(), url.trim())
      setRemotes(await api.gitRemotes(root))
      setOldRemote(null)
      setRemoteName('')
      setUrl('')
      useGit.getState().invalidateBranches(root)
      await useGit.getState().loadBranches(root, true)
    })
  return (
    <div
      className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35 p-4"
      onMouseDown={() => {
        if (!running && !gitBusy && !useUi.getState().confirmReq) onClose()
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        data-shortcut-dialog
        aria-label={t('git.settings.title')}
        onMouseDown={(event) => event.stopPropagation()}
        className={`${dialogFrame} flex h-[680px] max-h-[calc(100vh-32px)] w-[760px] max-w-full flex-col bg-bg`}
      >
        <div className={dialogHeader}>
          <h2 className={dialogTitle}>{t('git.settings.title')}</h2>
          <button
            aria-label={t('common.close')}
            disabled={running || gitBusy}
            className={dialogIconButton}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
        <div className="flex shrink-0 justify-start overflow-x-auto border-b border-line px-4 py-2">
          <SettingsChoices
            value={section}
            className="max-w-none flex-nowrap justify-start"
            onChange={setSection}
            disabled={running || gitBusy}
            label={t('git.settings.title')}
            options={[
              { value: 'general', label: t('git.settings.general') },
              { value: 'preview', label: t('git.preview.title') },
              { value: 'identity', label: t('git.commitIdentity') },
              { value: 'remotes', label: t('git.settings.remotes') },
              { value: 'about', label: t('git.settings.about') },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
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
                  <Row key={key} label={<GitSettingLabel messageKey={label} />}>
                    <Toggle
                      role="switch"
                      ariaLabel={t(label)}
                      value={preferences[key]}
                      disabled={running || gitBusy || !loaded || !root || !projectPreferences}
                      onChange={(value) =>
                        void run(() =>
                          root
                            ? useGit.getState().setProjectPreferences(root, { [key]: value })
                            : Promise.resolve(),
                        )
                      }
                    />
                  </Row>
                ))}
              </Card>
            </>
          ) : null}
          {section === 'identity' ? (
            <Card>
              <Row label={<GitSettingLabel messageKey="git.identityMode" />}>
                <SettingsChoices
                  label={t('git.identityMode')}
                  value={scope}
                  onChange={(value) => {
                    identityTouched.current = false
                    setScope(value)
                  }}
                  disabled={running || gitBusy || !loaded || !root}
                  options={[
                    { value: 'global', label: t('git.settings.global') },
                    { value: 'local', label: t('git.settings.project') },
                  ]}
                />
              </Row>
              {scope === 'local' ? (
                <Row label={<GitSettingLabel messageKey="git.settings.useGlobal" />}>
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
                  <GitSettingLabel messageKey="git.identityName" />
                  <input
                    aria-label={t('git.identityName')}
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
                  <GitSettingLabel messageKey="git.identityEmail" />
                  <input
                    aria-label={t('git.identityEmail')}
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
                  <button
                    className={dialogPrimaryButton}
                    disabled={
                      running ||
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
                        if (root) await useGit.getState().loadIdentity(root, true)
                      })
                    }
                  >
                    {t('common.save')}
                  </button>
                </div>
              </div>
            </Card>
          ) : null}
          {section === 'remotes' ? (
            <Card title={t('git.settings.projectHint')}>
              {remotes.map((remote) => (
                <Row key={remote.name} label={remote.name} hint={remote.url}>
                  <div className="flex gap-1">
                    <button
                      className={dialogSecondaryButton}
                      disabled={running || gitBusy}
                      onClick={() => {
                        setOldRemote(remote.name)
                        setRemoteName(remote.name)
                        setUrl(remote.url)
                      }}
                    >
                      {t('common.edit')}
                    </button>
                    <button
                      className={dialogDangerSecondaryButton}
                      disabled={running || gitBusy}
                      onClick={() =>
                        void run(async () => {
                          if (
                            !root ||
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
                    </button>
                  </div>
                </Row>
              ))}
              <div className="space-y-3 px-4 py-3">
                <label className="block text-xs text-muted">
                  <GitSettingLabel messageKey="git.settings.remoteName" />
                  <input
                    aria-label={t('git.settings.remoteName')}
                    className={`${inputStyle} mt-1`}
                    value={remoteName}
                    disabled={running || gitBusy || !loaded || !root}
                    onChange={(event) => setRemoteName(event.target.value)}
                  />
                </label>
                <label className="block text-xs text-muted">
                  <GitSettingLabel messageKey="git.settings.remoteUrl" />
                  <input
                    aria-label={t('git.settings.remoteUrl')}
                    className={`${inputStyle} mt-1`}
                    value={url}
                    disabled={running || gitBusy || !loaded || !root}
                    onChange={(event) => setUrl(event.target.value)}
                  />
                </label>
                <div className="flex justify-end gap-2">
                  {oldRemote ? (
                    <button
                      className={dialogSecondaryButton}
                      disabled={running || gitBusy}
                      onClick={() => {
                        setOldRemote(null)
                        setRemoteName('')
                        setUrl('')
                      }}
                    >
                      {t('common.cancel')}
                    </button>
                  ) : null}
                  <button
                    className={dialogPrimaryButton}
                    disabled={
                      running || gitBusy || !loaded || !root || !remoteName.trim() || !url.trim()
                    }
                    onClick={saveRemote}
                  >
                    {t(oldRemote ? 'common.save' : 'git.settings.addRemote')}
                  </button>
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
        </div>
      </div>
    </div>
  )
}

