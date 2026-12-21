import { registerCommandHandlers } from '../lib/commandRuntime'
import { terminalFocused } from '../store/terminal'
import { useEffect, useMemo, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SerializeAddon } from '@xterm/addon-serialize'
import { WebglAddon } from '@xterm/addon-webgl'
import { api, errorText } from '../lib/ipc'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { registerPtyHandler, useTerminal, type TerminalTab } from '../store/terminal'
import { buildTerminalTheme } from '../theme/xtermTheme'
import { terminalStack } from '../lib/fonts'
import { noteTerminalCommand } from '../lib/terminalGitSync'
import { budget } from '../lib/memoryBudget'
import { useMemoryProfile } from '../lib/useMemoryProfile'
import { isLayoutDragging, onLayoutDragging } from '../lib/layoutBus'
import { isMac, isWindows } from '../lib/paths'
import { shortcutKey } from '../lib/keys'
import { terminalSelections } from '../lib/terminalSelection'
import { createPtyWriteQueue, installTerminalInputBridge } from '../lib/terminalInput'
import { scanThemeReports, themeReport, type ThemeReportState } from '../lib/terminalThemeReport'
import { trackTerminalOutput } from '../lib/terminalTools'
import { registerTerminalActions } from '../lib/terminalActions'
import { copyTerminalHtml, copyTerminalSelection, readClipboardText } from '../lib/terminalClipboard'
import { agentUid } from '../store/agent'
import { activeRoot } from '../store/workspace'
import { t } from '../i18n'


/**
 * xterm drops printable punctuation while the platform shortcut modifier is held. Return the visible
 * character for combinations that should be treated as text input instead of terminal control keys.
 */
function terminalTextCharacter(event: KeyboardEvent, mac: boolean): string | null {
  const primary = mac ? event.metaKey : event.ctrlKey
  if (!primary || event.altKey || event.isComposing || event.keyCode === 229) return null
  if (event.key.length !== 1 || /[\p{L}\p{N}\s]/u.test(event.key)) return null
  // Preserve Ctrl+[ / Ctrl+\ and the rest of readline's control-key vocabulary on Windows/Linux.
  if (!mac && !event.shiftKey && event.key !== '=' && event.key !== '-') return null
  return event.key
}

/** Command + the physical slash key, including layouts/IMEs that report `Process` instead of a character. */
function isCommandSlash(event: KeyboardEvent, mac: boolean): boolean {
  if (!mac || !event.metaKey || event.ctrlKey || event.altKey) return false
  return event.code === 'Slash' || event.keyCode === 191 || shortcutKey(event) === '/'
}

type Props = {
  tab: TerminalTab
  active: boolean
}

export function TerminalView({ tab, active }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const ptyRef = useRef<string | null>(null)
  const activeRef = useRef(active)
  const panelOpenRef = useRef(useTerminal.getState().visible)
  const hadFocusRef = useRef(false)
  const documentVisibleRef = useRef(
    typeof document === 'undefined' || document.visibilityState === 'visible',
  )
  const flushOutputRef = useRef<() => void>(() => {})
  /** Whether the foreground app asked for mode-2031 theme reports (Claude Code does). */
  const themeReportRef = useRef<ThemeReportState>({ enabled: false, tail: '' })
  /** Latest report held while the view cannot parse output (hidden tab / panel / window). */
  const pendingThemeReportRef = useRef<string | null>(null)
  const notifyThemeRef = useRef<(dark: boolean) => void>(() => {})
  /** Set by the mount effect: later effects re-fit the terminal and need the same coalesced PTY resize */
  const ptySizeSyncRef = useRef<(immediate?: boolean) => void>(() => {})

  const panelOpen = useTerminal((s) => s.visible)
  const focusSeq = useTerminal((s) => s.focusSeq)

  const palette = useSettings((s) => s.palette)
  const fontSize = useSettings((s) => s.terminalFontSize)
  const fontFamily = useSettings((s) => s.fontFamily)
  const fontWeight = useSettings(s => s.terminalFontWeight)
  const fontItalic = useSettings(s => s.terminalFontItalic)
  const memoryProfile = useMemoryProfile()
  const scrollback = useSettings((s) => s.terminalScrollback)
  /** Effective buffer: each scrollback line keeps its cells in memory, so lightweight mode caps it */
  const effectiveScrollback = useMemo(
    () => budget.terminalScrollback(scrollback),
    [memoryProfile, scrollback],
  )
  const useWebgl = useSettings((s) => s.terminalWebgl)

  // Create the xterm instance and PTY session only once
  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    let disposed = false
    let unregister: (() => void) | null = null
    let webglAddon: WebglAddon | null = null
    themeReportRef.current = { enabled: false, tail: '' }
    const mac = isMac()

    const term = new Terminal({
      fontFamily: terminalStack(fontFamily, fontItalic),
      fontWeight,
      fontWeightBold: Math.min(900, fontWeight + 300),
      fontSize,
      lineHeight: 1.25,
      theme: buildTerminalTheme(palette),
      scrollback: effectiveScrollback,
      cursorBlink: true,
      cursorStyle: 'block',
      macOptionIsMeta: true,
      allowTransparency: false,
      // Right-click opens the app menu. xterm's macOS default replaces the selection with the word
      // under the cursor first, which would silently change what "Copy" copies.
      rightClickSelectsWord: false,
    })
    termRef.current = term
    const unregisterSelection = terminalSelections.register(tab.id, () => {
      const text = term.getSelection()
      if (!text) return null
      const root = tab.root || activeRoot()?.id || ''
      return { root, attachments: [{
        id: agentUid('context'), kind: 'terminal-selection', sourceRoot: root,
        capturedAt: Date.now(), text, label: t('terminal.title', { index: tab.ordinal }),
        startupRel: tab.root ? tab.rel : null,
      }] }
    }, () => term.hasSelection())
    const selectionChanged = term.onSelectionChange(() => terminalSelections.notify(tab.id))

    const fit = new FitAddon()
    term.loadAddon(fit)
    fitRef.current = fit

    // Copy-as-HTML serializes the selection with its ANSI colors; the addon is cheap and only
    // walks the buffer when the menu item runs.
    const serializer = new SerializeAddon()
    term.loadAddon(serializer)

    try {
      term.open(host)
    } catch (e) {
      console.error('终端初始化失败', errorText(e))
      return () => {
        selectionChanged.dispose()
        unregisterSelection()
        try {
          term.dispose()
        } catch {
          /* ignore */
        }
      }
    }

    // The WebGL renderer uses GPU memory; off by default, can be enabled in settings
    if (useWebgl) {
      try {
        webglAddon = new WebglAddon()
        webglAddon.onContextLoss(() => {
          try {
            webglAddon?.dispose()
          } catch {
            /* ignore */
          }
          webglAddon = null
          // Force one repaint after falling back to the DOM renderer, else half the screen may stay blank
          try {
            term.refresh(0, term.rows - 1)
          } catch {
            /* ignore */
          }
        })
        term.loadAddon(webglAddon)
      } catch {
        webglAddon = null
      }
    }

    const safeFit = () => {
      if (disposed) return
      if (!host.clientWidth || !host.clientHeight) return
      try {
        fit.fit()
      } catch {
        /* ignore odd container sizes */
      }
    }

    safeFit()

    // ConPTY resize is far more expensive than a Unix ioctl. Sending one per animation frame while
    // the window is dragged stalls shell output and makes the whole app jitter, so keep the visual
    // fit immediate but coalesce the shell resize, and never re-send an identical grid.
    let ptySize = { id: '', cols: 0, rows: 0 }
    let ptyResizeTimer: ReturnType<typeof setTimeout> | null = null
    const sendPtySize = () => {
      ptyResizeTimer = null
      const id = ptyRef.current
      if (disposed || !id) return
      if (ptySize.id === id && ptySize.cols === term.cols && ptySize.rows === term.rows) return
      ptySize = { id, cols: term.cols, rows: term.rows }
      void api.ptyResize(id, term.cols, term.rows)
    }
    /** ptyOpen already created the shell at this grid: remember it instead of resizing again */
    const rememberPtySize = (id: string, cols: number, rows: number) => {
      ptySize = { id, cols, rows }
    }
    /** immediate: a new/changed shell must get its size at once; otherwise Windows waits for the burst to settle */
    const syncPtySize = (immediate = false) => {
      if (ptyResizeTimer !== null) {
        clearTimeout(ptyResizeTimer)
        ptyResizeTimer = null
      }
      if (immediate || !isWindows()) sendPtySize()
      else ptyResizeTimer = setTimeout(sendPtySize, 120)
    }
    ptySizeSyncRef.current = syncPtySize

    // WebView2 paints xterm's DOM renderer more slowly than WKWebView does. A 128 KiB frame can
    // hold the main thread past a vsync on a build dump; half of it keeps typing and scrolling
    // responsive while the queue still drains in order.
    const MAX_WRITE = isWindows() ? 64 * 1024 : 128 * 1024
    const MAX_HIDDEN_QUEUE = 128 * 1024
    let outputQueue: string[] = []
    let outputSize = 0
    let flushRaf = 0
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    let writing = false

    const canWrite = () =>
      !disposed && activeRef.current && panelOpenRef.current && documentVisibleRef.current

    const tracking = trackTerminalOutput(term, failed => {
      if (!disposed && tab.root) useTerminal.getState().reportFailure(tab.id, tab.generation, failed)
    }, canWrite)
    const clearScreen = () => {
      tracking.reset()
      term.write('\x1b[2J\x1b[3J\x1b[H')
    }

    const trimOutputQueue = () => {
      while (outputSize > MAX_HIDDEN_QUEUE && outputQueue.length > 1) {
        const head = outputQueue.shift()
        if (!head) break
        outputSize -= head.length
      }
      if (outputSize <= MAX_HIDDEN_QUEUE || outputQueue.length === 0) return
      const head = outputQueue[0]
      let keep = head.length - (outputSize - MAX_HIDDEN_QUEUE)
      // Do not start a retained tail in the middle of a UTF-16 surrogate pair.
      if (keep > 0 && keep < head.length) {
        const code = head.charCodeAt(keep)
        if (code >= 0xdc00 && code <= 0xdfff) keep -= 1
      }
      outputQueue[0] = head.slice(Math.max(0, keep))
      outputSize = outputQueue[0].length
    }

    const clearFlushSchedule = () => {
      if (flushRaf) cancelAnimationFrame(flushRaf)
      if (flushTimer) clearTimeout(flushTimer)
      flushRaf = 0
      flushTimer = null
    }

    const scheduleFlush = () => {
      if (disposed || writing || outputSize === 0 || !canWrite()) return
      if (flushRaf || flushTimer) return
      // rAF is normally the right cadence, but an occluded WKWebView can throttle it for seconds.
      flushTimer = setTimeout(flush, 80)
      flushRaf = requestAnimationFrame(flush)
    }

    const takeChunk = (): string => {
      let remaining = MAX_WRITE
      const pieces: string[] = []
      while (remaining > 0 && outputQueue.length > 0) {
        const head = outputQueue[0]
        if (head.length <= remaining) {
          outputQueue.shift()
          outputSize -= head.length
          pieces.push(head)
          remaining -= head.length
          continue
        }
        let split = remaining
        // Never leave half of a surrogate pair on either side of a frame boundary.
        if (split > 0 && split < head.length) {
          const next = head.charCodeAt(split)
          const previous = head.charCodeAt(split - 1)
          if (next >= 0xdc00 && next <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) {
            split -= 1
            // At the one-unit edge, take the pair together rather than making no progress.
            if (split === 0) split = Math.min(head.length, remaining + 1)
          }
        }
        pieces.push(head.slice(0, split))
        outputQueue[0] = head.slice(split)
        outputSize -= split
        remaining = 0
      }
      return pieces.join('')
    }

    function flush() {
      clearFlushSchedule()
      if (disposed || writing || outputSize === 0 || !canWrite()) return
      writing = true
      const chunk = takeChunk()
      try {
        term.write(chunk, () => {
          writing = false
          if (!disposed) tracking.written()
          scheduleFlush()
        })
      } catch {
        writing = false
      }
    }

    /** Queue output locally. Hidden terminals keep only the newest 128 KiB tail. */
    const enqueue = (data: string) => {
      if (disposed || !data) return
      themeReportRef.current = scanThemeReports(themeReportRef.current, data)
      if (!themeReportRef.current.enabled) pendingThemeReportRef.current = null
      outputQueue.push(data)
      outputSize += data.length
      if (!canWrite()) trimOutputQueue()
      scheduleFlush()
    }

    /**
     * A hidden view does not parse PTY output, so an immediate report would make the app query OSC 11
     * and time out. Hold it until output is parsed again, then notify with the current side.
     */
    const flushThemeReport = () => {
      const report = pendingThemeReportRef.current
      const id = ptyRef.current
      if (!report || !id || !canWrite() || !themeReportRef.current.enabled) return
      pendingThemeReportRef.current = null
      void api.ptyWrite(id, report)
    }

    flushOutputRef.current = () => {
      if (!canWrite()) trimOutputQueue()
      flush()
      scheduleFlush()
      flushThemeReport()
    }

    notifyThemeRef.current = (dark) => {
      if (!ptyRef.current || !themeReportRef.current.enabled) return
      pendingThemeReportRef.current = themeReport(dark)
      flushThemeReport()
    }

    /** Take over an existing PTY and replay output buffered while unmounted */
    const attach = (id: string) => {
      ptyRef.current = id
      const registered = registerPtyHandler(id, enqueue)
      unregister = registered.unregister
      if (registered.backlog) enqueue(registered.backlog)
    }

    let launching = false
    const start = async () => {
      // The view may only be remounting (panel collapsed / terminal tab switched): reuse the backend
      // session that is still running instead of spawning a fresh shell on every mount
      const live = useTerminal.getState().tabs.find((t) => t.id === tab.id)
      if (live?.ptyId) {
        attach(live.ptyId)
        safeFit()
        syncPtySize(true)
        return
      }
      try {
        const cols = term.cols
        const rows = term.rows
        const id = await api.ptyOpen(tab.root, tab.rel, cols, rows, useSettings.getState().palette.dark)
        const current = useTerminal.getState().tabs.find(item => item.id === tab.id)
        if (disposed || !current || current.ptyId || current.generation !== tab.generation || current.root !== tab.root) {
          void api.ptyClose(id)
          return
        }
        attach(id)
        rememberPtySize(id, cols, rows)
        const command = useTerminal.getState().setPtyId(tab.id, id)
        if (command) {
          launching = true
          writePty(command + '\r')
        }
      } catch (e) {
        if (!disposed) {
          try {
            term.write(`\r\n\x1b[31m${errorText(e)}\x1b[0m\r\n`)
          } catch {
            /* ignore */
          }
        }
      }
    }
    const ptyWriteQueue = createPtyWriteQueue((data) => {
      if (!ptyRef.current) return Promise.resolve()
      const send = api.ptyWrite(ptyRef.current, data)
      if (!launching) return send
      launching = false
      return send.catch(error => {
        if (!disposed) useUi.getState().toast(errorText(error), 'error')
      })
    })

    const writePty = (data: string) => {
      if (!data || !ptyRef.current) return
      if (/[\r\n]/.test(data)) {
        noteTerminalCommand(ptyRef.current)
        tracking.submit()
      }
      ptyWriteQueue.push(data)
    }

    void start()

    const inputBridge = installTerminalInputBridge({
      host,
      getTextarea: () => term.textarea,
      writePty,
      onUserInput: () => {
        if (term.buffer.active.baseY !== term.buffer.active.viewportY) {
          term.scrollToBottom()
        }
      },
    })

    const dataSub = term.onData((data) => {
      if (disposed) return
      inputBridge.noteXtermData(data)
      writePty(data)
    })

    const unregisterCommands = registerCommandHandlers({
      'terminal.clear': { available: () => !disposed && terminalFocused() && term.element?.contains(document.activeElement) === true,
        run: clearScreen },
    })

// Safety net: even if xterm skips its custom key handler (e.g. WKWebView IME Process/229),
    // Tab / Shift+Tab must never move DOM focus out of the terminal.
    const preventTabFocusEscape = (event: KeyboardEvent) => {
      if ((event.key === 'Tab' || event.code === 'Tab') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
      }
    }
    const onHostFocusIn = () => {
      hadFocusRef.current = true
    }
    const onHostFocusOut = (event: FocusEvent) => {
      // Ignore focusout caused by switching to another OS app so window focus restores the terminal.
      if (!document.hasFocus()) return
      const next = event.relatedTarget
      if (next instanceof Node && host.contains(next)) return
      hadFocusRef.current = false
    }
    host.addEventListener('keydown', preventTabFocusEscape)
    host.addEventListener('focusin', onHostFocusIn)
    host.addEventListener('focusout', onHostFocusOut)

    const copySelection = () => {
      const text = term.getSelection()
      if (text) void copyTerminalSelection(text)
    }

    // Menu clicks move focus to the button, which unmounts with the menu; hand it back to the
    // terminal so the next keystroke goes to the shell instead of nowhere.
    const focusTerm = () => {
      try {
        term.focus()
      } catch {
        /* ignore */
      }
    }

    // The panel renders the menu but not the xterm instance, so it dispatches these by tab id.
    const unregisterActions = registerTerminalActions(tab.id, {
      readOutput: tracking.read,
      hasSelection: () => !disposed && term.hasSelection(),
      copy: () => {
        copySelection()
        focusTerm()
      },
      copyHtml: () => {
        const text = term.getSelection()
        if (!text) return
        void copyTerminalHtml(serializer.serializeAsHTML({ onlySelection: true }), text)
        focusTerm()
      },
      selectAll: () => {
        term.selectAll()
        focusTerm()
      },
      paste: () => {
        void readClipboardText().then((text) => {
          if (!text || disposed) return
          term.paste(text)
          focusTerm()
        })
      },
      clear: () => {
        clearScreen()
        focusTerm()
      },
      // "Kill terminal" ends the shell only: the tab stays and shows the exited banner with Restart.
      // Closing the tab is still the × / trash action, which reaps the PTY and removes the tab.
      kill: () => { if (ptyRef.current) void api.ptyClose(ptyRef.current) },
    })

    // Intercept a few VSCode-style combos; everything else goes to the shell unchanged.
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') return true

      // Tab / Shift+Tab: never let the browser move DOM focus out of the terminal.
      if ((event.key === 'Tab' || event.code === 'Tab') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
      }

      const primary = mac ? event.metaKey : event.ctrlKey
      const key = shortcutKey(event)

      // ⌘/ is a direct question-mark input. WebKit can report Process/229 while a Chinese IME is
      // active and may never commit text while Command is held, so bypass composition handling and
      // send the character on keydown instead of waiting or polling.
      if (isCommandSlash(event, mac)) {
        event.preventDefault()
        event.stopPropagation()
        writePty('?')
        return false
      }

      // Bypass xterm 5.5's stale `_keyDownSeen` / deferred textarea diff on WKWebView key rollover
      // and IME English-mode `input -> keydown(229)` delivery.
      if (!inputBridge.handleKeyDown(event)) {
        return false
      }

      // Known app shortcuts already won in App's capture handler. For the rest, send punctuation that
      // xterm would otherwise drop while Command (or Ctrl+Shift on Windows/Linux) is held.
      const text = terminalTextCharacter(event, mac)
      if (text !== null) {
        event.preventDefault()
        event.stopPropagation()
        writePty(text)
        return false
      }

      if (!primary || event.shiftKey || event.altKey || (mac ? event.ctrlKey : event.metaKey)) return true

      // ⌘← / ⌘→ (Ctrl on Windows / Linux): start / end of line.
      // xterm swallows Meta + arrow on macOS, so send readline's ^A / ^E instead.
      if (key === 'arrowleft' || key === 'arrowright' || event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        event.preventDefault()
        event.stopPropagation()
        writePty(key === 'arrowleft' || event.code === 'ArrowLeft' ? '\x01' : '\x05')
        return false
      }

      // ⌘Backspace on macOS: kill to start of line (^U), matching VSCode / Cursor.
      if (mac && (key === 'backspace' || event.code === 'Backspace')) {
        event.preventDefault()
        event.stopPropagation()
        writePty('\x15')
        return false
      }
      return true
    })

    // The bundled font loads asynchronously: remeasure once ready so the first frame does not use
    // the fallback font's (wrong) column width
    void document.fonts?.ready.then(() => {
      if (disposed) return
      safeFit()
      term.refresh(0, term.rows - 1)
      syncPtySize(true)
    })

    // Dragging the splitter resizes the container every frame. Continuous fit outruns xterm's repaint
    // and skews line heights / overlaps text; skip during the drag, correct once on release.
    let fitRaf = 0
    const scheduleFit = () => {
      if (disposed || fitRaf) return
      fitRaf = requestAnimationFrame(() => {
        fitRaf = 0
        if (disposed || isLayoutDragging()) return
        safeFit()
        syncPtySize()
      })
    }

    const ro = new ResizeObserver(scheduleFit)
    ro.observe(host)
    const offDrag = onLayoutDragging((active) => {
      if (!active) scheduleFit()
    })

    return () => {
      // Order matters: set the flag, then drop observers, then dispose, so callbacks cannot re-enter
      disposed = true
      tracking.dispose()
      inputBridge.dispose()
      ptyWriteQueue.dispose()
      host.removeEventListener('keydown', preventTabFocusEscape)
      host.removeEventListener('focusin', onHostFocusIn)
      host.removeEventListener('focusout', onHostFocusOut)
      ro.disconnect()
      offDrag()
      if (fitRaf) cancelAnimationFrame(fitRaf)
      fitRaf = 0
      if (ptyResizeTimer) clearTimeout(ptyResizeTimer)
      ptyResizeTimer = null
      clearFlushSchedule()
      outputQueue = []
      outputSize = 0
      flushOutputRef.current = () => {}
      notifyThemeRef.current = () => {}
      pendingThemeReportRef.current = null
      ptySizeSyncRef.current = () => {}
      try {
        unregisterCommands()
        unregisterActions()
        dataSub.dispose()
      } catch {
        /* ignore */
      }
      selectionChanged.dispose()
      unregisterSelection()
      try {
        unregister?.()
      } catch {
        /* ignore */
      }
      unregister = null
      try {
        webglAddon?.dispose()
      } catch {
        /* ignore */
      }
      webglAddon = null
      try {
        term.dispose()
      } catch {
        /* ignore */
      }
      termRef.current = null
      fitRef.current = null
      ptyRef.current = null
    }
    // Create only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    activeRef.current = active
    flushOutputRef.current()
  }, [active])

  useEffect(() => {
    panelOpenRef.current = panelOpen
    flushOutputRef.current()
  }, [panelOpen])

  // Visibility changes can stop rAF entirely; resume the per-terminal queue as soon as it runs again.
  useEffect(() => {
    const onVisibility = () => {
      documentVisibleRef.current = document.visibilityState === 'visible'
      flushOutputRef.current()
    }
    const onFocus = () => {
      documentVisibleRef.current = true
      flushOutputRef.current()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Back from another app / minimized: WKWebView paused rendering, so xterm's glyph cache may be
// only half painted (large blank areas / misplaced text). On return, fit + full repaint and sync the PTY size.
  useEffect(() => {
    let raf = 0
    let retry: ReturnType<typeof setTimeout> | null = null

    const restore = () => {
      if (document.visibilityState === 'hidden') return
      if (raf) cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        raf = 0
        const term = termRef.current
        const host = hostRef.current
        const fit = fitRef.current
        if (!term || !host || !fit) return
        // Right after resuming the container may still be 0-sized; retry later
        if (!host.clientWidth || !host.clientHeight) {
          if (retry) clearTimeout(retry)
          retry = setTimeout(restore, 150)
          return
        }
        try {
          fit.fit()
        } catch {
          /* ignore */
        }
        try {
          term.refresh(0, term.rows - 1)
        } catch {
          /* ignore */
        }
        ptySizeSyncRef.current()
        if (activeRef.current && panelOpenRef.current && hadFocusRef.current && document.hasFocus()) {
          try {
            term.focus()
          } catch {
            /* ignore */
          }
        }
      })
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible') restore()
    }

    window.addEventListener('focus', restore)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      if (retry) clearTimeout(retry)
      window.removeEventListener('focus', restore)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => {
    if (!active) return
    const host = hostRef.current
    const term = termRef.current
    const fit = fitRef.current
    if (!host || !term || !fit) return
    let retry: ReturnType<typeof setTimeout> | null = null
    const apply = (allowRetry: boolean) => {
      if (!host.clientWidth) {
        if (allowRetry) retry = setTimeout(() => apply(false), 60)
        return
      }
      try {
        fit.fit()
      } catch {
        /* ignore */
      }
      try {
        term.refresh(0, term.rows - 1)
      } catch {
        /* ignore */
      }
      ptySizeSyncRef.current()
      try {
        term.focus()
      } catch {
        /* ignore */
      }
    }
    const id = requestAnimationFrame(() => apply(true))
    return () => {
      cancelAnimationFrame(id)
      if (retry) clearTimeout(retry)
    }
  }, [active, focusSeq])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.theme = buildTerminalTheme(palette)
    // Set the theme first: the notified app re-queries OSC 11 and must receive the new background.
    notifyThemeRef.current(palette.dark)
  }, [palette])

  useEffect(() => {
    const term = termRef.current
    const host = hostRef.current
    if (!term) return
    let disposed = false
    const stack = terminalStack(fontFamily, fontItalic)
    term.options.fontSize = fontSize
    term.options.fontFamily = stack
    term.options.fontWeight = fontWeight
    term.options.fontWeightBold = Math.min(900, fontWeight + 300)
    if (host && host.clientWidth > 0 && fitRef.current) {
      try {
        fitRef.current.fit()
      } catch {
        /* ignore */
      }
      ptySizeSyncRef.current()
    }
    if (document.fonts?.load) void Promise.all([
      document.fonts.load(`${fontWeight} ${fontSize}px ${stack}`),
      document.fonts.load(`${Math.min(900, fontWeight + 300)} ${fontSize}px ${stack}`),
    ]).then(() => {
      if (disposed || termRef.current !== term) return
      term.clearTextureAtlas()
      term.refresh(0, Math.max(0, term.rows - 1))
      if (host && host.clientWidth > 0 && fitRef.current) {
        try { fitRef.current.fit() } catch { /* hidden terminal */ }
        ptySizeSyncRef.current()
      }
    }).catch(() => {})
    return () => { disposed = true }
  }, [fontFamily, fontWeight, fontItalic, fontSize])

  useEffect(() => {
    const term = termRef.current
    // Setting scrollback trims the buffer right away, so switching lightweight mode on releases terminal memory
    if (term) term.options.scrollback = effectiveScrollback
  }, [effectiveScrollback])

  return (
    <div
      ref={hostRef}
      className="h-full w-full overflow-hidden"
      onMouseDown={(event) => {
        if (event.button !== 0) return
        const target = event.target
        if (!(target instanceof HTMLElement)) return
        if (
          target === hostRef.current ||
          target === termRef.current?.element ||
          (target.classList.contains('xterm-viewport') && event.nativeEvent.offsetX < target.clientWidth - 16)
        ) {
          event.preventDefault()
          termRef.current?.focus()
        }
      }}
    />
  )
}
