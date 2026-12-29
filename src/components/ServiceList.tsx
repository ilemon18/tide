import { useState } from 'react'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { useTerminal } from '../store/terminal'
import { useSettings } from '../store/settings'
import { useGoLive } from '../store/goLive'
import { useUi } from '../store/ui'
import { Button } from './Button'

export default function ServiceList({ root, close }: {root: string; close: () => void}) {
  const t = useT()
  const tabs = useTerminal(s => s.tabs)
  const servers = useGoLive(s => s.servers)
  const browser = useSettings(s => s.browserEnabled)
  const [port,setPort] = useState('')
  const [probe,setProbe] = useState<{port:string; open:boolean; owner:string|null}>()
  function report(error: unknown) { useUi.getState().toast(errorText(error), 'error') }
  function open(url: string) {
    void (browser ? api.browserOpen(url) : api.browserOpenExternal(url)).catch(report)
  }
  return <div className="space-y-1 p-2">
    {tabs.filter(tab => tab.root === root && tab.command).map(tab =>
      <div key={tab.id} className="flex flex-wrap items-center gap-2">
        <button className="min-w-0 flex-1 truncate text-left text-accent" title={tab.command}
          onClick={() => { close(); useTerminal.getState().activate(tab.id); useTerminal.getState().setVisible(true) }}>{tab.command}</button>
        <span>{tab.exited ? t('terminal.exited') : tab.service && tab.ptyId ? t('agent.tasks.running') : 'PTY ' + tab.ordinal}{tab.exitCode != null && ' · ' + tab.exitCode}</span>
        {tab.port && <Button size="sm" onClick={() => setPort(String(tab.port))}>:{tab.port} ?</Button>}
        {tab.service && tab.exited && <Button size="sm" onClick={() => {
          close()
          useTerminal.getState().open(root,'',tab.command,true)
        }}>{t('terminal.rerun')}</Button>}
        {tab.service && tab.ptyId && !tab.exited && <Button size="sm" onClick={() =>
          void api.ptyWrite(tab.ptyId!, '\x03').catch(report)}>Ctrl+C</Button>}
        {!tab.exited && <Button size="sm" variant="dangerQuiet" onClick={async () => {
          if (!await useUi.getState().confirm({title:t('terminal.killTip'),message:tab.command ?? root,
            confirmText:t('terminal.kill'),danger:true})) return
          const terminal = useTerminal.getState()
          if (terminal.tabs.some(v => v.id === tab.id && v.generation === tab.generation && v.root === root)) terminal.close(tab.id)
        }}>{t('terminal.kill')}</Button>}
      </div>)}
    {servers.filter(s => s.root === root).map(s => <div key={s.id} className="flex items-center gap-2">
      <button className="text-accent" onClick={() => open(s.url)}>{s.url}</button>
      <Button size="sm" onClick={() => void useGoLive.getState().stop(s.id)}>{t('live.stop',{port:s.port})}</Button>
    </div>)}
    <div className="flex flex-wrap items-center gap-2">
      <input className="ui-field w-24" type="number" min="1" max="65535" aria-label={t('flow.probe')} value={port} onChange={e => setPort(e.target.value)} />
      <Button size="sm" disabled={!/^\d+$/.test(port) || +port < 1 || +port > 65535}
        onClick={() => void api.localPort(+port).then(value => setProbe({port,...value})).catch(report)}>{t('flow.probe')}</Button>
      {probe?.port === port && (probe.open
        ? <button className="text-accent" onClick={() => open('http://localhost:' + Number(port))}>http://localhost:{Number(port)} · {probe.owner ?? t('flow.unknown')}</button>
        : <span>{t('flow.closed')}</span>)}
    </div>
  </div>
}
