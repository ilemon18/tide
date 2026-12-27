import { createRoot } from 'react-dom/client'
import './styles/index.css'
import { App } from './App'
import { startWelcomeSession } from './lib/useAppStartup'
import { useSettings } from './store/settings'
import { monoFontOption } from './lib/fonts'
import { awaitCatalog } from './i18n'
import { setupPtyEvents } from './store/terminal'
import { setupFsEvents } from './store/watcher'
import { watchDisplayScale } from './lib/displayScale'
import { suppressDefaultContextMenu } from './lib/contextMenu'
import { trackFocusModality } from './lib/focusModality'

// App menus handle the same event; only the webview's default menu is suppressed.
suppressDefaultContextMenu(document)
trackFocusModality(window)

// Before the first paint: the editor and terminal pick their glyph weight from the display
watchDisplayScale()

async function boot() {
  const welcomeSession = startWelcomeSession(window.location.search)
  await useSettings.getState().load()
  const { locale, fontFamily, fontSize } = useSettings.getState()
  const catalog = awaitCatalog(locale)
  // Warm code fonts alongside translations. Only restored editors need metrics before first paint.
  const family = monoFontOption(fontFamily).family
  if (family && document.fonts) {
    const fonts = Promise.all([...new Set([13, fontSize])].map(size =>
      document.fonts.load(`${size}px "${family}"`).catch(() => {}),
    ))
    if (!welcomeSession) await fonts
  }
  await catalog
  void setupPtyEvents()
  void setupFsEvents()

  const container = document.getElementById('root')
  if (!container) throw new Error('#root element is missing')
  createRoot(container).render(<App welcomeSession={welcomeSession} />)
}

void boot()
