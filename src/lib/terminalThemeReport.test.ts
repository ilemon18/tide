import { describe, expect, it } from 'vitest'
import { scanThemeReports, themeReport, type ThemeReportState } from './terminalThemeReport'

const initial: ThemeReportState = { enabled: false, tail: '' }

describe('terminal theme reports', () => {
  it('tracks DEC mode 2031 from PTY output', () => {
    expect(scanThemeReports(initial, '\x1b[?2031h').enabled).toBe(true)
    expect(scanThemeReports({ enabled: true, tail: '' }, '\x1b[?2031l').enabled).toBe(false)
  })

  it('uses the last mode switch when both appear in one chunk', () => {
    expect(scanThemeReports(initial, '\x1b[?2031h text \x1b[?2031l').enabled).toBe(false)
    expect(scanThemeReports(initial, '\x1b[?2031l text \x1b[?2031h').enabled).toBe(true)
  })

  it('recognizes a sequence split across chunks', () => {
    const first = scanThemeReports(initial, 'prompt\x1b[?20')
    expect(first.enabled).toBe(false)
    const second = scanThemeReports(first, '31h')
    expect(second.enabled).toBe(true)
    const colored = scanThemeReports(second, '\x1b[32mok\x1b[0m')
    expect(colored.tail).toBe('')
    expect(scanThemeReports(colored, 'next line')).toBe(colored)
  })

  it('leaves the state untouched for plain output', () => {
    const enabled = { enabled: true, tail: '' }
    expect(scanThemeReports(enabled, 'ordinary output')).toBe(enabled)
  })

  it('emits the documented report bytes', () => {
    expect(themeReport(true)).toBe('\x1b[?997;1n')
    expect(themeReport(false)).toBe('\x1b[?997;2n')
  })
})
