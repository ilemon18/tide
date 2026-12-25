import { useState } from 'react'
import { useT } from '../i18n'
import { openSettings } from '../lib/actions'
import { api } from '../lib/ipc'
import { useShortcut } from '../lib/useShortcut'
import { Icon } from './Icon'

const GUIDE_KEY = 'tide.welcome.guide.v1'

function initialState(firstVisit: boolean) {
  try {
    const saved = localStorage.getItem(GUIDE_KEY)
    return saved === null ? firstVisit : saved === 'open'
  } catch { return firstVisit }
}

export function WelcomeGuide({ firstVisit }: { firstVisit: boolean }) {
  const t = useT()
  const [expanded, setExpanded] = useState(() => initialState(firstVisit))
  const [tools, setTools] = useState<[string, boolean][] | null>(null)
  const [scanning, setScanning] = useState(false)
  const [failed, setFailed] = useState(false)
  const shortcuts = [
    [t('commands.view.search'), useShortcut('view.search')],
    [t('commands.view.sidebar'), useShortcut('view.sidebar')],
    [t('commands.agent.ask'), useShortcut('agent.ask')],
  ]
  const toggle = () => {
    setExpanded(!expanded)
    try { localStorage.setItem(GUIDE_KEY, expanded ? 'closed' : 'open') } catch { /* window only */ }
  }
  const scan = async () => {
    if (scanning) return
    setScanning(true)
    try {
      const next = await api.welcomeTools()
      const unchanged = tools?.length === next.length &&
        tools.every(([name, found], i) => name === next[i][0] && found === next[i][1])
      if (!unchanged) setTools(next)
      setFailed(false)
    } catch { setFailed(true) }
    finally { setScanning(false) }
  }
  const action = 'cursor-pointer rounded-[var(--r-control)] px-2 py-1 text-xs text-accent hover:bg-hover disabled:cursor-wait'

  return (
    <section aria-label={t('welcome.guide')} className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <button type="button" aria-expanded={expanded} onClick={toggle}
          className="flex cursor-pointer items-center gap-1 py-1 text-xs font-medium text-muted hover:text-fg">
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={13} />
          {t('welcome.guide')}
        </button>
        {expanded && <button type="button" className={action} disabled={scanning} onClick={() => void scan()}>
          {t(scanning ? 'welcome.scanning' : tools || failed ? 'welcome.rescan' : 'welcome.scan')}
        </button>}
      </div>
      {expanded && <>
        <p className="mt-1 text-xs leading-relaxed text-muted">{t('welcome.guideHint')}</p>
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {shortcuts.map(([label, keys]) => keys && <div key={label} className="flex flex-wrap items-center gap-1.5">
            <dt className="text-muted">{label}</dt>
            <dd><kbd className="rounded bg-panel px-1.5 py-0.5 text-fg/90">{keys}</kbd></dd>
          </div>)}
        </dl>
        <div role="status" aria-live="polite" aria-busy={scanning}>
          {failed && <p className="mt-2 text-xs text-warning">{t('welcome.scanFailed')}</p>}
          {tools && <div className="mt-3 flex flex-wrap gap-1.5">
            {tools.map(([name, found]) => <span key={name}
              className="inline-flex items-center gap-1 rounded bg-panel px-2 py-1 text-xs">
              {name}
              <span className={found ? 'text-success' : 'text-muted'}>
                {t(found ? 'welcome.found' : 'welcome.missing')}
              </span>
            </span>)}
          </div>}
        </div>
        <div className="-ml-2 mt-1.5 flex flex-wrap">
          <button type="button" className={action} onClick={() => openSettings('keys')}>{t('settings.section.keys.label')}</button>
          <button type="button" className={action} onClick={() => openSettings('editor')}>{t('settings.editor.recovery')}</button>
          <button type="button" className={action} onClick={() => openSettings('agent')}>{t('settings.section.agent.label')}</button>
        </div>
      </>}
    </section>
  )
}
