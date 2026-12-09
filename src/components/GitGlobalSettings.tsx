import { useEffect, useState } from 'react'
import { api, errorCode, type GitGlobalConfiguration } from '../lib/ipc'
import { useT, type MessageKey } from '../i18n'
import { useUi } from '../store/ui'
import { useGit, waitForIndexQueue } from '../store/git'
import { reportGitError } from '../lib/gitErrors'
import { Card, Row, SettingsChoices, settingsInput, settingsPicker } from './SettingsControls'
import { dialogDangerSecondaryButton, dialogPrimaryButton } from './DialogControls'
import { Picker } from './Picker'

const common: [string, MessageKey][] = [['merge.log', 'git.settings.mergeLog'], ['merge.ff', 'git.settings.fastForward'], ['pull.rebase', 'git.settings.pullRebase'], ['fetch.prune', 'git.settings.prune'], ['rerere.enabled', 'git.settings.rerere'], ['core.autocrlf', 'git.settings.autocrlf'], ['submodule.recurse', 'git.config.submoduleRecurse'], ['tide.checkSubmodules', 'git.config.checkSubmodules']]
const advanced: [string, MessageKey][] = [['core.ignorecase', 'git.config.ignorecase'], ['core.longpaths', 'git.config.longpaths'], ['http.sslVerify', 'git.config.sslVerify'], ['core.protectNTFS', 'git.config.protectNtfs']]
export function GitGlobalSettings({ root }: { root: string | null }) {
  const t = useT(), busy = useGit(s => Boolean(s.busy));
  const [section, setSection] = useState<'common' | 'aliases' | 'advanced'>('common');
  const [data, setData] = useState<GitGlobalConfiguration | null>(null), [refresh, setRefresh] = useState(0), [running, setRunning] = useState(false);
  const [alias, setAlias] = useState(''), [command, setCommand] = useState(''), [base, setBase] = useState(''), [prefix, setPrefix] = useState(''), [scope, setScope] = useState<'global' | 'system'>('global');
  useEffect(() => {
    let alive = true; const id = `global-config:${crypto.randomUUID()}`;
    void api.gitGlobalConfiguration(id).then(data => { if (alive) setData(data) }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, '', t('git.settings.globalOptions')) });
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) };
  }, [refresh]);
  const run = async (operation: () => Promise<unknown>, warning?: string) => {
    if (running || busy) return;
    if (warning && !(await useUi.getState().confirm({ title: t('git.config.confirm'), message: warning, danger: true }))) return;
    setRunning(true); useGit.getState().setBusy('settings');
    try { if (root) await waitForIndexQueue(root); await operation(); setRefresh(value => value + 1) }
    catch (error) { reportGitError(error, '', t('git.settings.globalOptions')) }
    finally { setRunning(false); useGit.getState().setBusy(null) }
  };
  const locked = running || busy;
  const choice = (key: string, label: MessageKey) => {
    const value = key === 'core.longpaths' && scope === 'system' ? data?.systemLongpaths ?? '' : data?.options[key] ?? '';
    const values = key === 'merge.ff' ? ['', 'true', 'false', 'only'] : key === 'pull.rebase' ? ['', 'true', 'false', 'merges', 'interactive'] : key === 'core.autocrlf' ? ['', 'true', 'false', 'input'] : ['', 'true', 'false'];
    if (value && !values.includes(value)) values.push(value);
    return <Row key={key} label={t(label)} hint={key}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {key === 'core.longpaths' ? <SettingsChoices label={t('git.config.scope')} value={scope} disabled={locked} onChange={setScope} options={[{ value: 'global', label: t('git.settings.global') }, { value: 'system', label: t('git.config.system') }]} /> : null}
        <Picker label={t(label)} hideLabel value={value} disabled={locked} className={`${settingsPicker} w-[150px]`} options={values.map(id => ({ id, label: id === '' ? t('git.settings.unset') : id === 'true' ? t('git.settings.on') : id === 'false' ? t('git.settings.off') : id }))}
          onPick={value => void run(() => api.gitSetGlobalOption(key, value, key === 'core.longpaths' ? scope : 'global'), value === 'false' && key === 'http.sslVerify' ? t('git.config.sslWarning') : value === 'false' && key === 'core.protectNTFS' ? t('git.config.ntfsWarning') : key === 'core.longpaths' && scope === 'system' ? t('git.config.systemWarning') : undefined)} />
      </div>
    </Row>;
  };
  return <>
    <div className="mb-4 overflow-x-auto"><SettingsChoices label={t('git.settings.globalOptions')} value={section} onChange={setSection} className="max-w-none flex-nowrap justify-start" options={(['common', 'aliases', 'advanced'] as const).map(value => ({ value, label: t(`git.config.${value}`) }))} /></div>
    {!data ? <p className="p-4 text-xs text-muted">{t('diff.loading')}</p> : section === 'common' ? <Card>{common.map(([key, label]) => choice(key, label))}</Card> : section === 'aliases' ? <>
      <Card>{data.aliases.map(entry => <Row key={entry.key} label={<button className="text-left font-mono" onClick={() => { setAlias(entry.key.slice(6)); setCommand(entry.value) }}>{entry.key.slice(6)}</button>}><div className="flex min-w-0 items-center gap-3"><span title={entry.value} className="max-w-[300px] truncate font-mono text-xs text-muted">{entry.value}</span><button className={dialogDangerSecondaryButton} disabled={locked} onClick={() => void run(() => api.gitEditGlobalEntry(entry.key, entry.value, true))}>{t('common.delete')}</button></div></Row>)}</Card>
      <Card><div className="space-y-3 px-4 py-3"><label className="block text-xs text-muted">{t('git.config.aliasName')}<input className={`${settingsInput} mt-1`} value={alias} disabled={locked} onChange={event => setAlias(event.target.value)} placeholder="cm" /></label><label className="block text-xs text-muted">{t('git.config.aliasCommand')}<input className={`${settingsInput} mt-1`} value={command} disabled={locked} onChange={event => setCommand(event.target.value)} placeholder="commit" /></label><div className="flex justify-end"><button className={dialogPrimaryButton} disabled={locked || !alias.trim() || !command.trim()} onClick={() => void run(() => api.gitEditGlobalEntry(`alias.${alias.trim()}`, command.trim()), command.trim().startsWith('!') ? t('git.config.aliasWarning') : undefined)}>{t('common.save')}</button></div></div></Card>
    </> : <>
      <Card>{advanced.map(([key, label]) => choice(key, label))}</Card>
      <Card title={t('git.config.rewrites')}>{data.rewrites.map((entry, index) => <Row key={`${entry.key}:${index}`} label={<span className="break-all font-mono text-xs">{entry.value} → {entry.key.slice(4, -10)}</span>}><button className={dialogDangerSecondaryButton} disabled={locked} onClick={() => void run(() => api.gitEditGlobalEntry(entry.key, entry.value, true))}>{t('common.delete')}</button></Row>)}<div className="space-y-3 px-4 py-3"><label className="block text-xs text-muted">{t('git.config.oldPrefix')}<input className={`${settingsInput} mt-1`} value={prefix} disabled={locked} onChange={event => setPrefix(event.target.value)} placeholder="git://" /></label><label className="block text-xs text-muted">{t('git.config.newPrefix')}<input className={`${settingsInput} mt-1`} value={base} disabled={locked} onChange={event => setBase(event.target.value)} placeholder="https://" /></label><div className="flex justify-end"><button className={dialogPrimaryButton} disabled={locked || !base || !prefix} onClick={() => void run(() => api.gitEditGlobalEntry(`url.${base}.insteadOf`, prefix))}>{t('common.add')}</button></div></div></Card>
    </>}
  </>;
}
