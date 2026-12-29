import { claimService } from '../store/terminal'
import { registerCommandHandlers } from '../lib/commandRuntime'
import { terminalFocused } from '../store/terminal'
import { memo, useEffect, useMemo, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SerializeAddon } from '@xterm/addon-serialize'
import type { WebglAddon } from '@xterm/addon-webgl'
import { api, errorText } from '../lib/ipc'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { beginPtyOpen, registerPtyHandler, setupPtyEvents, useTerminal, type TerminalTab } from '../store/terminal'
import { buildTerminalTheme } from '../theme/xtermTheme'
import { terminalStack } from '../lib/fonts'
import { noteTerminalCommand } from '../lib/terminalGitSync'
import { budget } from '../lib/memoryBudget'
import { useMemoryProfile } from '../lib/useMemoryProfile'
import { TerminalOutput, terminalWriteSize } from '../lib/terminalOutput'
import { createTerminalFitCache, createTerminalFitScheduler } from '../lib/terminalLayout'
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

export const TerminalView = memo(function TerminalView({ tab, active }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const layoutRef = useRef<ReturnType<typeof createTerminalFitScheduler> | null>(null)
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
  const panelOpen = useTerminal((s) => s.visible)
  const focusSeq = useTerminal(s => active ? s.focusSeq : 0)

  const palette = useSettings((s) => s.palette)
  const appliedPalette = useRef(palette)
  const fitRevision = useRef(0)
  const fontSize = useSettings((s) => s.terminalFontSize)
  const fontFamily = useSettings((s) => s.fontFamily)
  const fontWeight = useSettings((s) => s.terminalFontWeight)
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

    appliedPalette.current = palette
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

    if (useWebgl) {
      void import('@xterm/addon-webgl').then(({ WebglAddon }) => {
        if (disposed) return
        const addon = new WebglAddon()
        webglAddon = addon
        addon.onContextLoss(() => {
          if (disposed || webglAddon !== addon) return
          webglAddon = null
          addon.dispose()
          fitRevision.current++
          layout.request('repaint')
        })
        term.loadAddon(addon)
        fitRevision.current++
        layout.request('repaint')
      }).catch(() => {
        // Keep the DOM renderer when WebGL is unavailable.
        try { webglAddon?.dispose() } catch { /* incomplete activation */ }
        webglAddon = null
      })
    }

    const canMeasure = () => !disposed && host.clientWidth > 0 && host.clientHeight > 0
    const grid = createTerminalFitCache(() => fit.fit())
    let revision = fitRevision.current
    const safeFit = () => {
      if (revision !== fitRevision.current) {
        grid.invalidate()
        revision = fitRevision.current
      }
      try {
        grid.measure(host.clientWidth, host.clientHeight, window.devicePixelRatio)
      } catch {
        /* ignore odd container sizes */
      }
    }

    if (canMeasure()) safeFit()

    // ConPTY resize is far more expensive than a Unix ioctl. Sending one per animation frame while
    // the window is dragged stalls shell output and makes the whole app jitter, so keep the visual
    // fit immediate but coalesce the shell resize, and never re-send an identical grid.
    const windows = isWindows()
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
      if (immediate || !windows) sendPtySize()
      else ptyResizeTimer = setTimeout(sendPtySize, 120)
    }

    let writeSize = budget.terminalFrameChars(windows)
    const output = new TerminalOutput()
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

    const clearFlushSchedule = () => {
      if (flushRaf) cancelAnimationFrame(flushRaf)
      if (flushTimer) clearTimeout(flushTimer)
      flushRaf = 0
      flushTimer = null
    }

    const scheduleFlush = () => {
      if (disposed || writing || output.length === 0 || !canWrite()) return
      if (flushRaf || flushTimer) return
      // rAF is normally the right cadence, but an occluded WKWebView can throttle it for seconds.
      flushTimer = setTimeout(flush, 80)
      flushRaf = requestAnimationFrame(flush)
    }

    function flush() {
      clearFlushSchedule()
      if (disposed || writing || output.length === 0 || !canWrite()) return
      writing = true
      const chunk = output.take(writeSize)
      const started = windows ? performance.now() : 0
      try {
        term.write(chunk, () => {
          writing = false
          if (disposed) return
          if (windows && canWrite()) writeSize = terminalWriteSize(windows, writeSize, chunk.length, performance.now() - started)
          output.acknowledge(writeSize)
          tracking.written()
          scheduleFlush()
        })
      } catch {
        writing = false
        output.acknowledge(writeSize)
        scheduleFlush()
      }
    }

    const trimHidden = () => {
      output.trim()
      output.acknowledge(Infinity)
    }

    /** Trim only hidden output. Visible sessions drain in order. */
    const enqueue = (data: string, acknowledge?: () => void) => {
      if (disposed) return
      if (data) {
        themeReportRef.current = scanThemeReports(themeReportRef.current, data)
        if (!themeReportRef.current.enabled) pendingThemeReportRef.current = null
        output.push(data)
      }
      if (acknowledge) output.checkpoint(acknowledge)
      if (!canWrite()) {
        trimHidden()
        return
      }
      if (!writing && !output.length) output.acknowledge(0)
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
      if (!canWrite()) trimHidden()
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
        if (canWrite()) syncPtySize(true)
        return
      }
      const finishOpen = beginPtyOpen()
      try {
        await setupPtyEvents()
        if (disposed) return
        const cols = term.cols
        const rows = term.rows
        if (tab.service && !claimService(tab)) return
        const dark = useSettings.getState().palette.dark
        const id = tab.service && tab.command
          ? await api.ptyOpen(tab.root, tab.rel, cols, rows, dark, tab.command)
          : await api.ptyOpen(tab.root, tab.rel, cols, rows, dark)
        const current = useTerminal.getState().tabs.find(item => item.id === tab.id)
        if ((disposed && !tab.service) || !current || current.ptyId || current.generation !== tab.generation || current.root !== tab.root) {
          void api.ptyClose(id)
          return
        }
        if (disposed) {
          useTerminal.getState().setPtyId(tab.id,id)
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
        if (tab.service) useTerminal.setState(s => ({tabs:s.tabs.map(v =>
          v.id === tab.id && v.generation === tab.generation ? {...v,exited:true,failed:true} : v)}))
        if (!disposed) {
          try {
            term.write(`\r\n\x1b[31m${errorText(e)}\x1b[0m\r\n`)
          } catch {
            /* ignore */
          }
        }
      } finally {
        finishOpen()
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

    // ResizeObserver will fire again when a zero-sized host becomes measurable.
    const layout = createTerminalFitScheduler(
      canWrite,
      () => !isLayoutDragging() && canMeasure(),
      reason => {
        safeFit()
        syncPtySize()
        if (reason === 'resize') return
        // WKWebView can resume with a partially painted glyph cache.
        try {
          term.refresh(0, term.rows - 1)
          if (reason === 'activate' || (reason === 'restore' && hadFocusRef.current && document.hasFocus())) {
            term.focus()
          }
        } catch {
          /* The renderer may be resetting after a context loss. */
        }
      },
    )
    layoutRef.current = layout
    const ro = new ResizeObserver(() => layout.request('resize'))
    ro.observe(host)
    const offDrag = onLayoutDragging(dragging => {
      if (!dragging) layout.request('resize')
    })

    const restore = () => {
      documentVisibleRef.current = document.visibilityState !== 'hidden'
      flushOutputRef.current()
      if (canWrite()) layout.request('restore')
      else layout.cancel()
    }
    document.addEventListener('visibilitychange', restore)
    window.addEventListener('focus', restore)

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
      document.removeEventListener('visibilitychange', restore)
      window.removeEventListener('focus', restore)
      layout.cancel()
      layoutRef.current = null
      if (ptyResizeTimer) clearTimeout(ptyResizeTimer)
      ptyResizeTimer = null
      clearFlushSchedule()
      output.clear()
      output.acknowledge(0)
      flushOutputRef.current = () => {}
      notifyThemeRef.current = () => {}
      pendingThemeReportRef.current = null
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
      ptyRef.current = null
    }
    // Create only on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    activeRef.current = active
    panelOpenRef.current = panelOpen
    flushOutputRef.current()
    if (active && panelOpen) layoutRef.current?.request('activate')
    else layoutRef.current?.cancel()
  }, [active, panelOpen, focusSeq])

  useEffect(() => {
    if (!activeRef.current || !panelOpenRef.current || !documentVisibleRef.current) flushOutputRef.current()
  }, [memoryProfile])

  useEffect(() => {
    const term = termRef.current
    if (!term || palette === appliedPalette.current) return
    appliedPalette.current = palette
    term.options.theme = buildTerminalTheme(palette)
    // Set the theme first: the notified app re-queries OSC 11 and must receive the new background.
    notifyThemeRef.current(palette.dark)
  }, [palette])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    let disposed = false
    const stack = terminalStack(fontFamily, fontItalic)
    const bold = Math.min(900, fontWeight + 300)
    const options = term.options
    if (options.fontSize !== fontSize || options.fontFamily !== stack ||
        options.fontWeight !== fontWeight || options.fontWeightBold !== bold) {
      if (options.fontSize !== fontSize) options.fontSize = fontSize
      if (options.fontFamily !== stack) options.fontFamily = stack
      if (options.fontWeight !== fontWeight) options.fontWeight = fontWeight
      if (options.fontWeightBold !== bold) options.fontWeightBold = bold
      fitRevision.current++
      layoutRef.current?.request('repaint')
    }
    const fonts = document.fonts
    if (fonts?.load) {
      const pending = [fontWeight, bold].map(weight => `${weight} ${fontSize}px ${stack}`)
        .filter(font => !fonts.check?.(font))
      if (pending.length) void Promise.allSettled(pending.map(font => fonts.load(font))).then(() => {
        if (disposed || termRef.current !== term) return
        term.clearTextureAtlas()
        fitRevision.current++
        layoutRef.current?.request('repaint')
      })
    }
    return () => { disposed = true }
  }, [fontFamily, fontWeight, fontItalic, fontSize])

  useEffect(() => {
    const term = termRef.current
    // Setting scrollback trims the buffer right away, so switching lightweight mode on releases terminal memory
    if (term && term.options.scrollback !== effectiveScrollback) {
      term.options.scrollback = effectiveScrollback
      fitRevision.current++
      layoutRef.current?.request('resize')
    }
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
})
