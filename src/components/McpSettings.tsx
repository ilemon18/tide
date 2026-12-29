import { useEffect, useState } from 'react'
import { t } from '../i18n'
import { Row, Card, Toggle } from './SettingsControls'
import { Button } from './Button'
import { control, useMcp, type Review } from '../store/mcp'
import { activeRoot } from '../store/workspace'
import { useUi } from '../store/ui'
import { api } from '../lib/ipc'
import { copyText } from '../lib/clipboard'
import { copyMcpSecret } from '../lib/mcpClipboard'
import { clientConfig, connectionInfo, formats } from '../lib/mcpClientConfig'
import { compareDiskText, editorText } from '../lib/diskComparison'
import { openSettings } from '../lib/actions'

const groups = ['files', 'editor', 'git', 'navigate', 'suggest', 'agent', 'write', 'terminal'] as const
export async function mcpAction(action: string, format = 'JSON', port?: number) {
  const s = useMcp.getState().status
  if (action === 'start' && !s?.running)
    return control('start', { port: port ?? s?.config.port ?? 17391, root: activeRoot()?.id })
  if (action === 'stop') return control('stop')
  if ((action === 'copy' || action === 'copyAll') && s?.running) {
    const url = 'http://127.0.0.1:' + s.config.port + '/mcp'
    return action === 'copyAll'
      ? copyMcpSecret(t('mcp.connection'), (token) => connectionInfo(format, url, token))
      : copyMcpSecret(format, (token) => clientConfig(format, url, token))
  }
  if (action === 'reset' && s?.running) {
    if (await useUi.getState().confirm({ title: t('mcp.reset'), message: t('mcp.invalidate'), danger: true }))
      await control('reset')
    return
  }
  openSettings('mcp')
}
function Changes({ review: r }: { review: Review }) {
  const [show, set] = useState(false)
  const diff = show ? compareDiskText(r.before, editorText(r.content)) : null
  const decide = (accept: boolean) => void import('../lib/mcpBridge').then((m) => m.decide(r, accept))
  return (
    <div className="p-2">
      <Row label={r.path} hint={r.client + ' · ' + r.root}>
        {r.state === 'pending' ? (
          <>
            <Button onClick={() => set(!show)}>Diff</Button>
            <Button onClick={() => decide(false)}>{t('mcp.reject')}</Button>
            <Button onClick={() => decide(true)}>{t('mcp.apply')}</Button>
          </>
        ) : (
          t(`mcp.${r.state}`)
        )}
      </Row>
      {diff && (
        <div className="max-h-72 overflow-auto select-text">
          {diff.blocks.map((b, i) => (
            <pre key={i} className="whitespace-pre-wrap break-all">
              @@ {b.localFrom + 1} → {b.diskFrom + 1} @@{'\n'}
              <span className="text-red-500">
                {diff.local
                  .slice(b.localFrom, b.localTo)
                  .map((s) => '- ' + s)
                  .join('')}
              </span>
              {'\n'}
              <span className="text-green-500">
                {diff.disk
                  .slice(b.diskFrom, b.diskTo)
                  .map((s) => '+ ' + s)
                  .join('')}
              </span>
            </pre>
          ))}
        </div>
      )}
    </div>
  )
}
export default function McpSettings() {
  const s = useMcp((v) => v.status),
    reviews = useMcp((v) => v.reviews)
  const [port, setPort] = useState(''),
    [format, setFormat] = useState('JSON'),
    [token, setToken] = useState('')
  useEffect(() => {
    void control()
  }, [])
  useEffect(() => setToken(''), [s?.running, s?.config.port])
  if (!s) return null
  const { enabled, permissions, port: current } = s.config
  const url = 'http://127.0.0.1:' + current + '/mcp'
  const start = () => void mcpAction('start', format, Number(port || current))
  return (
    <>
      <Card>
        <Row leading label={t('mcp.start')} hint={t('mcp.hint')}>
          <Toggle
            value={enabled}
            role="switch"
            ariaLabel={t('mcp.start')}
            onChange={(on) => (on ? start() : void control('stop'))}
          />
        </Row>
        {!enabled && (
          <Row label={t('mcp.port')}>
            <input
              className="ui-field h-8 w-24"
              type="number"
              min={1024}
              max={65535}
              aria-label={t('mcp.port')}
              value={port || current}
              onChange={(e) => setPort(e.target.value)}
            />
          </Row>
        )}
        {enabled && (
          <Row label={s.failed ? t('mcp.failed') : url}>
            {s.running ? (
              <Button onClick={() => copyText(url, 'URL')}>{t('agent.copy')}</Button>
            ) : (
              <>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  aria-label={t('mcp.port')}
                  className="ui-field h-8 w-24"
                  value={port || current}
                  onChange={(e) => setPort(e.target.value)}
                />
                <Button onClick={start}>{t('common.retry')}</Button>
              </>
            )}
          </Row>
        )}
        {s.running && (
          <>
            <Row label={t('mcp.token')} hint={token || '••••••••'}>
              <Button onClick={async () => setToken(token ? '' : await api.mcpControl<string>('token'))}>
                {token ? t('mcp.hide') : t('agent.activitySummary.show')}
              </Button>
              <Button onClick={() => copyMcpSecret(t('mcp.token'), (value) => value)}>
                {t('agent.copy')}
              </Button>
              <Button
                onClick={() => {
                  setToken('')
                  void mcpAction('reset')
                }}
              >
                {t('settings.agent.custom.resetForm')}
              </Button>
            </Row>
            <Row label={t('mcp.connection')} hint={t('mcp.private')}>
              <select
                className="ui-field ui-picker h-8 cursor-pointer"
                aria-label={t('mcp.copy')}
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                {formats.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <Button onClick={() => mcpAction('copy', format)}>{t('mcp.copyConfig')}</Button>
              <Button variant="primary" onClick={() => mcpAction('copyAll', format)}>
                {t('mcp.copyAll')}
              </Button>
            </Row>
          </>
        )}
      </Card>
      {s.running && (
        <>
          {reviews.length > 0 && (
            <Card title={t('mcp.review')}>
              {reviews.map((r) => (
                <Changes key={r.id + r.path} review={r} />
              ))}
            </Card>
          )}
          <Card title={t('mcp.projects')}>
            {s.roots.map((root) => (
              <Row key={root} label={root}>
                <Toggle
                  ariaLabel={root}
                  value={s.allowed.includes(root)}
                  onChange={() => void control('root', root)}
                />
              </Row>
            ))}
          </Card>
          <Card title={t('mcp.permissions')}>
            <div className="flex gap-2 p-2">
              {(['read', 'collab', 'auto'] as const).map((preset, i) => (
                <Button key={preset} onClick={() => control('permissions', groups.slice(0, [3, 6, 8][i]))}>
                  {t(`mcp.${preset}`)}
                </Button>
              ))}
            </div>
            {groups.map((key) => (
              <Row key={key} label={t(`mcp.${key}`)}>
                <Toggle
                  ariaLabel={t(`mcp.${key}`)}
                  value={permissions.includes(key)}
                  onChange={(on) =>
                    void control(
                      'permissions',
                      on ? [...permissions, key] : permissions.filter((k) => k !== key),
                    )
                  }
                />
              </Row>
            ))}
          </Card>
          <Card title={t('mcp.clients') + ' · ' + Object.keys(s.clients ?? {}).length}>
            {Object.entries(s.clients ?? {}).map(([id, c]) => (
              <Row key={id} label={c.name + ' · ' + c.calls}>
                <Button onClick={() => control('disconnect', id)}>{t('mcp.disconnect')}</Button>
              </Row>
            ))}
          </Card>
          <Card title={t('mcp.activity')}>
            <div className="max-h-64 overflow-auto">
              {s.history?.map((v, i) => (
                <Row key={i} label={(v.failed ? '✗ ' : '✓ ') + v.client + ' · ' + v.name} hint={v.root}>
                  {new Date(v.time).toLocaleTimeString()} · {v.ms} ms
                </Row>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  )
}
