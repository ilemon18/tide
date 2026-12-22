import { useEffect, useState } from 'react'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { api, type GitSshInfo } from '../lib/ipc'
import { useT } from '../i18n'
import { useUi } from '../store/ui'
import { Card, settingsInput } from './SettingsControls'
import { buttonPrimaryClass, buttonSecondaryClass, buttonDangerQuietClass } from './Button'
import { reportGitError } from '../lib/gitErrors'

export function GitSshSettings({ root, info, locked, run }: { root: string | null; info: GitSshInfo; locked: boolean; run: (operation: () => Promise<unknown>) => Promise<void> }) {
  const t = useT()
  const [keyPath, setKeyPath] = useState(''), [configPath, setConfigPath] = useState('')
  const [choosing, setChoosing] = useState(false)
  const unavailable = locked || choosing
  const current = info.global
  useEffect(() => { setKeyPath(current.paths?.keyPath ?? ''); setConfigPath(current.paths?.configPath ?? '') }, [current.command])
  const choose = async (key: boolean) => {
    if (unavailable) return
    setChoosing(true)
    try {
      const path = await openDialog({ multiple: false, directory: false, title: t(key ? 'git.ssh.keyFile' : 'git.ssh.configFile'), defaultPath: (key ? keyPath : configPath || info.configPath) || undefined })
      if (typeof path === 'string') { if (key) setKeyPath(path); else setConfigPath(path) }
    } catch (error) { reportGitError(error, root ?? '', t('git.settings.sshConfig')) }
    finally { setChoosing(false) }
  }
  const save = async (reset = false) => {
    if (current.paths === null && !(await useUi.getState().confirm({ title: t('git.config.confirm'), message: t('git.ssh.replaceCustom') }))) return
    await run(() => api.gitSetSshPaths({ keyPath: reset ? '' : keyPath, configPath: reset ? '' : configPath }, current.command))
  }
  const changed = keyPath !== (current.paths?.keyPath ?? '') || configPath !== (current.paths?.configPath ?? '')
  return <>
    <Card title={t('git.settings.sshConfig')}>

      <div className="space-y-3 px-4 py-3">
        <label className="block text-xs text-muted">{t('git.ssh.keyFile')}<div className="mt-1 flex gap-2"><input aria-label={t('git.ssh.keyFile')} className={`${settingsInput} min-w-0 flex-1 font-mono`} maxLength={4096} value={keyPath} disabled={unavailable} placeholder={t('git.ssh.defaultKey')} onChange={event => setKeyPath(event.target.value)} /><button className={`${buttonSecondaryClass} shrink-0`} disabled={unavailable} onClick={() => void choose(true)}>{t('git.ssh.browse')}</button></div></label>
        <label className="block text-xs text-muted">{t('git.ssh.configFile')}<div className="mt-1 flex gap-2"><input aria-label={t('git.ssh.configFile')} className={`${settingsInput} min-w-0 flex-1 font-mono`} maxLength={4096} value={configPath} disabled={unavailable} placeholder={info.configPath} onChange={event => setConfigPath(event.target.value)} /><button className={`${buttonSecondaryClass} shrink-0`} disabled={unavailable} onClick={() => void choose(false)}>{t('git.ssh.browse')}</button></div></label>
        {current.paths === null ? <p className="text-xs text-warning">{t('git.ssh.replaceCustom')}</p> : null}
        {info.environmentOverride ? <p className="text-xs text-warning">{t('git.ssh.environmentOverride')}</p> : null}
        <div className="flex justify-end gap-2"><button className={buttonSecondaryClass} disabled={unavailable || !current.command} onClick={() => void save(true)}>{t('git.ssh.useDefault')}</button><button className={buttonPrimaryClass} disabled={unavailable || !changed} onClick={() => void save()}>{t('common.save')}</button></div>
      </div>
    </Card>
    <Card title={t('git.ssh.effective')}><div className="select-text break-all px-4 py-3 font-mono text-xs text-muted">{info.effectiveCommand || t('git.ssh.defaultKey')}</div>
      {info.hosts.map(host => <div key={host.host} className="border-t border-line-soft px-4 py-3 text-xs"><p className="font-semibold text-fg">{host.host}</p><dl className="mt-2 grid grid-cols-[110px_1fr] gap-1 text-muted">{Object.entries(host).filter(([key]) => key !== 'host').map(([key, value]) => <div key={key} className="contents"><dt>{key}</dt><dd className="select-text whitespace-pre-wrap break-all font-mono text-fg/85">{value}</dd></div>)}</dl></div>)}
    </Card>
    <Card title={t('git.settings.keys')}><div className="select-text space-y-1 px-4 py-3 text-xs text-muted">{info.keys.length ? info.keys.map(key => <p className="break-all font-mono" key={key}>{key}</p>) : t('git.settings.noKeys')}</div></Card>
  </>
}
