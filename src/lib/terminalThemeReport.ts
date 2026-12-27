/**
 * DEC private mode 2031 lets a terminal push light/dark changes to the foreground app. Claude Code
 * enables it and listens for `\x1b[?997;1n` (dark) / `\x1b[?997;2n` (light); xterm.js 5.5 does not
 * implement the mode or these reports, so the terminal view tracks the request in PTY output and
 * writes the report itself when the palette changes.
 */
const ENABLE = '\x1b[?2031h'
const DISABLE = '\x1b[?2031l'
/** Longest prefix that can be split across two PTY chunks (sequence length minus one). */
const TAIL = ENABLE.length - 1

export type ThemeReportState = {
  enabled: boolean
  /** Trailing bytes kept so an enable/disable sequence split across chunks is still recognized. */
  tail: string
}

export function scanThemeReports(state: ThemeReportState, data: string): ThemeReportState {
  // Most output is plain text; only join a retained partial sequence when it could continue one.
  if (state.tail === '' && !data.includes('\x1b')) return state
  const scan = state.tail + data
  const on = scan.lastIndexOf(ENABLE)
  const off = scan.lastIndexOf(DISABLE)
  // Keep only a possible split control sequence. Ordinary text after ANSI colors
  // can then take the fast path again without retaining the previous log chunk.
  const end = scan.slice(-TAIL)
  const escape = end.lastIndexOf('\x1b')
  const candidate = escape < 0 ? '' : end.slice(escape)
  return {
    enabled: on < 0 && off < 0 ? state.enabled : on > off,
    tail: ENABLE.startsWith(candidate) || DISABLE.startsWith(candidate) ? candidate : '',
  }
}

/** Report bytes for an app that has enabled mode 2031; never send them unsolicited. */
export function themeReport(dark: boolean): string {
  return dark ? '\x1b[?997;1n' : '\x1b[?997;2n'
}
