import { useEffect, useRef, useState } from 'react'
import { api, errorCode, type GitAuthentication, type GitSshInfo } from '../lib/ipc'
import { useT } from '../i18n'
import { useUi } from '../store/ui'
import { useTabs } from '../store/tabs'
import { useGit, waitForIndexQueue } from '../store/git'
import { reportGitError } from '../lib/gitErrors'
import { Card, Row, settingsInput as input, settingsPicker } from './SettingsControls'
import { dialogDangerSecondaryButton, dialogPrimaryButton, dialogSecondaryButton } from './DialogControls'

import { Picker } from './Picker'
import { Icon } from './Icon'
import { GitSshSettings } from './GitSshSettings'
export function GitEnvironmentSettings({ root, section, onClose }: { root: string | null; section: 'authentication' | 'ssh'; onClose?: () => void }) {
  const t = useT(), busy = useGit(s => Boolean(s.busy))
  const [auth, setAuth] = useState<GitAuthentication | null>(null), [ssh, setSsh] = useState<GitSshInfo | null>(null)
  const [loading, setLoading] = useState(true), [running, setRunning] = useState(false), [url, setUrl] = useState(''), [username, setUsername] = useState(''), [password, setPassword] = useState(''), [refresh, setRefresh] = useState(0)
  const [showPassword, setShowPassword] = useState(false), [helper, setHelper] = useState(''), [verified, setVerified] = useState(false), [newAccount, setNewAccount] = useState(false)
  const testId = useRef(''), newAccountRef = useRef(false)
  useEffect(() => { setUrl(''); setUsername(''); setPassword(''); setNewAccount(false); newAccountRef.current = false; setShowPassword(false) }, [root, section])
  useEffect(() => { setVerified(false) }, [url, username, password])
  useEffect(() => () => { if (testId.current) void api.gitCancelRead(testId.current).catch(() => {}) }, [])
  useEffect(() => {
    let alive = true; const id = `environment:${crypto.randomUUID()}`; setLoading(true)
    const read = section === 'authentication' ? api.gitAuthentication(null, id).then(data => { if (alive) { setAuth(data); setUrl(current => current || (newAccountRef.current ? '' : data.accounts[0]?.url ?? '')); setUsername(current => current || (newAccountRef.current ? '' : data.accounts[0]?.username ?? '')) } })
        : api.gitSshInfo(null, id).then(data => { if (alive) setSsh(data) })
    void read.catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root ?? '', t('git.settings.title')) }).finally(() => { if (alive) setLoading(false) })
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) }
  }, [root, section, refresh])
  const run = async (operation: () => Promise<unknown>) => {
    if (running || busy) return; setRunning(true); useGit.getState().setBusy('settings')
    try { if (root) await waitForIndexQueue(root); await operation(); setRefresh(value => value + 1) }
    catch (error) { reportGitError(error, root ?? '', t('git.settings.title')) }
    finally { setRunning(false); useGit.getState().setBusy(null) }
  }
  if (loading) return <div className="p-4 text-xs text-muted">{t('diff.loading')}</div>
  if (section === 'ssh') return ssh ? <GitSshSettings root={root} info={ssh} locked={busy || running} run={run} /> : null
  const accounts = auth?.accounts ?? []
  const globalHelpers = auth?.globalHelpers ?? []
  const selected = accounts.find(account => account.url === url && account.username === username)
  const accountId = (account: { url: string; username: string }) => JSON.stringify([account.url, account.username])
  const status = password ? 'draft' : selected?.status ?? (selected?.stored ? 'saved' : selected ? 'unavailable' : 'missing')
  const locked = busy || running
  const openConfig = (scope: 'global' | 'local') => void run(async () => { const path = await api.gitPrepareConfig(root, scope); await useTabs.getState().openExternalFile(path); onClose?.() })
  const test = async () => {
    if (locked) return
    setRunning(true); useGit.getState().setBusy('settings'); setVerified(false)
    const id = `credential-test:${crypto.randomUUID()}`; testId.current = id
    try { if (root) await waitForIndexQueue(root); await api.gitTestCredential(null, id, { url, username, password: password || null, remove: false }); setVerified(true) }
    catch (error) { if (errorCode(error) !== 'git.readCancelled') reportGitError(error, root ?? '', t('git.auth.test')) }
    finally { setRunning(false); useGit.getState().setBusy(null); testId.current = '' }
  }
  const save = async () => {
    if (password && auth?.helpers.some(helper => helper.split(' ')[0] === 'store') && !(await useUi.getState().confirm({ title: t('git.config.confirm'), message: t('git.config.storeWarning'), danger: true }))) return
    await run(async () => { await api.gitSaveCredential(null, { url, username, password: password || null, remove: false }); setPassword(''); setShowPassword(false) })
  }
  return <>
    <Card title={t('git.auth.globalAccounts')}><div className="space-y-3 px-4 py-3">
      <Picker label={t('git.settings.accounts')} hideLabel className={`${settingsPicker} w-full`} value={newAccount ? '__new__' : selected ? accountId(selected) : '__new__'} disabled={locked}
        onPick={value => { const account = accounts.find(item => accountId(item) === value); setNewAccount(!account); newAccountRef.current = !account; setUrl(account?.url ?? ''); setUsername(account?.username ?? ''); setPassword(''); setShowPassword(false) }}
        options={[...accounts.map(account => ({ id: accountId(account), label: `${account.host}${account.username ? ` · ${account.username}` : ''}`, description: t(`git.auth.${account.status ?? (account.stored ? 'saved' : 'unavailable')}`) })), { id: '__new__', label: t('git.auth.new') }]} />
      <label className="block text-xs text-muted">{t('git.settings.host')}<input aria-label={t('git.settings.host')} disabled={locked} maxLength={4096} className={`${input} mt-1`} value={url} onChange={event => setUrl(event.target.value)} placeholder="https://" /></label>
      <label className="block text-xs text-muted">{t('git.settings.username')}<input aria-label={t('git.settings.username')} disabled={locked} maxLength={1024} autoComplete="username" className={`${input} mt-1`} value={username} onChange={event => setUsername(event.target.value)} /></label>
      <div className="text-xs"><div className="flex items-center justify-between gap-2"><label className="text-muted" htmlFor="git-credential-password">{t('git.settings.password')}</label><span className={status === 'saved' ? 'text-success' : 'text-muted'}>{t(`git.auth.${status}`)}</span></div>
        <div className="relative mt-1"><input id="git-credential-password" aria-label={t('git.settings.password')} disabled={locked} maxLength={65536} type={showPassword ? 'text' : 'password'} autoComplete="new-password" placeholder={selected?.stored ? t('git.auth.replacePassword') : undefined} className={`${input} pr-9`} value={password} onChange={event => setPassword(event.target.value)} />
          <button type="button" aria-label={t(showPassword ? 'git.auth.hidePassword' : 'git.auth.showPassword')} data-tip={t(showPassword ? 'git.auth.hidePassword' : 'git.auth.showPassword')} aria-pressed={showPassword} disabled={locked || !password} className="absolute inset-y-0 right-1 flex w-7 items-center justify-center rounded-[var(--r-control)] text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40" onClick={() => setShowPassword(value => !value)}><Icon name="eye" size={14} /></button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {verified ? <span className="mr-auto text-xs text-success">{t('git.auth.testSuccess')}</span> : null}
        <button className={dialogDangerSecondaryButton} disabled={locked || !selected?.stored || !selected.username} onClick={() => void useUi.getState().confirm({ title: t('git.settings.removeCredential'), message: `${selected?.host ?? ''}\n${selected?.username ?? ''}`, danger: true }).then(ok => { if (ok && selected) void run(async () => { await api.gitSaveCredential(null, { url: selected.url, username: selected.username, password: null, remove: true }); setPassword(''); setShowPassword(false) }) })}>{t('git.settings.removeCredential')}</button>
        {running && testId.current ? <button className={dialogSecondaryButton} onClick={() => void api.gitCancelRead(testId.current).catch(() => {})}>{t('common.cancel')}</button> : null}
        <button className={dialogSecondaryButton} disabled={locked || !url || (!password && !auth?.helpers.length)} onClick={() => void test()}>{t('git.auth.test')}</button>
        <button className={dialogPrimaryButton} disabled={locked || !url || !username || (!password && !verified) || !auth?.helpers.length} onClick={() => void save()}>{t('common.save')}</button>
      </div>
      {auth?.discoveryLimited ? <p className="text-xs text-muted">{t('git.auth.discoveryHint')}</p> : null}
    </div></Card>
    <Card title={t('git.auth.globalHelpers')}>
      {globalHelpers.map((value, index) => <Row key={`${index}:${value}`} label={<span className="font-mono text-xs">{value}</span>}><button className={dialogDangerSecondaryButton} disabled={locked} onClick={() => void run(() => api.gitEditGlobalEntry('credential.helper', value, true))}>{t('common.delete')}</button></Row>)}
      <div className="space-y-3 px-4 py-3"><div className="flex items-center gap-2"><Picker label={t('git.settings.helpers')} hideLabel value={helper} className={`${settingsPicker} flex-1`} disabled={locked} options={['', 'osxkeychain', 'manager', 'libsecret', 'cache', 'store'].map(id => ({ id, label: id || t('git.config.chooseHelper') }))} onPick={setHelper} /><button className={dialogPrimaryButton} disabled={locked || !helper || globalHelpers.includes(helper)} onClick={() => void (async () => { if (helper === 'store' && !(await useUi.getState().confirm({ title: t('git.config.confirm'), message: t('git.config.storeWarning'), danger: true }))) return; await run(() => api.gitEditGlobalEntry('credential.helper', helper)) })()}>{t('common.add')}</button><button className={dialogSecondaryButton} disabled={locked} onClick={() => openConfig('global')}>{t('common.edit')}</button></div>
        {auth?.helpers.some(value => value.split(' ')[0] === 'store') || helper === 'store' ? <p className="text-xs text-warning">{t('git.auth.storeHint')}</p> : null}
        {auth && auth.helpers.join('\n') !== globalHelpers.join('\n') ? <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-3"><div className="min-w-0 text-xs"><p className="text-muted">{t('git.auth.effectiveHelpers')}</p><p className="mt-1 break-all font-mono">{auth.helpers.join(' · ') || t('git.settings.unset')}</p></div></div> : null}
      </div>
    </Card>
  </>
}
