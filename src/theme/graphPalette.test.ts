// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { cssVars, palettes } from './palettes'
import {
  graphLaneKeys,
  graphLanePaletteCssVars,
  graphLaneSeedColorsDark,
  graphLaneSeedColorsLight,
} from './graphPalette'
import { gitLaneColor, gitLaneForeground, gitLaneKeys, readGitLaneForegrounds, readGitTrackingForegrounds } from '../lib/gitGraphColors'

function rgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '')
  return [0, 2, 4].map(offset => parseInt(value.slice(offset, offset + 2), 16)) as [number, number, number]
}

function luminance(hex: string) {
  const linear = (value: number) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  }
  const [red, green, blue] = rgb(hex).map(linear)
  return red * 0.2126 + green * 0.7152 + blue * 0.0722
}

function contrast(first: number, second: number) {
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

it('keeps Liquid Glass and One UI 9 body and syntax text readable on solid surfaces', () => {
  for (const p of [palettes['liquid-glass-light'], palettes['liquid-glass-dark'], palettes['one-ui-9-light'], palettes['one-ui-9-dark']]) {
    for (const text of [p.ui.fg, p.ui.muted, ...Object.values(p.syntax)]) {
      expect(contrast(luminance(text), luminance(p.ui.bg)), p.id + text).toBeGreaterThanOrEqual(4.5)
    }
    for (const surface of [p.ui.panel, p.ui.popup, p.ui.selection, p.ui.active]) {
      expect(contrast(luminance(p.ui.fg), luminance(surface))).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(luminance(p.ui.accentFg), luminance(p.ui.accent))).toBeGreaterThanOrEqual(4.5)
  }
})

it('keeps graph colors aligned with lane keys and wraps lane colors', () => {
  const count = graphLaneKeys.length
  expect(gitLaneKeys).toEqual(graphLaneKeys)
  expect(graphLaneSeedColorsDark).toHaveLength(count)
  expect(graphLaneSeedColorsLight).toHaveLength(count)
  expect(gitLaneColor(count)).toBe(gitLaneColor(0))
  expect(gitLaneColor(count + 1)).toBe(gitLaneColor(1))
  expect(gitLaneColor(-1)).toBe(gitLaneColor(count - 1))
})

it('keeps every graph color visible and branch label readable for all bundled themes', () => {
  for (const palette of Object.values(palettes)) {
    const variables = cssVars(palette)
    for (const key of gitLaneKeys) {
      const color = variables[`--c-graph-${key}`]
      expect(color, `${palette.id}:${key}`).toMatch(/^#[0-9a-f]{6}$/i)
      expect(contrast(luminance(palette.ui.bg), luminance(color)), `${palette.id}:${key}`).toBeGreaterThanOrEqual(3)
      expect(contrast(luminance(gitLaneForeground(color)), luminance(color)), `${palette.id}:${key} badge text`).toBeGreaterThanOrEqual(4.5)
    }
  }
})

it('keeps filled ahead and behind chips readable across all bundled themes', () => {
  for (const palette of Object.values(palettes)) {
    for (const color of [palette.ui.success, palette.ui.warning]) {
      const foreground = gitLaneForeground(color)
      expect(contrast(luminance(foreground), luminance(color)), `${palette.id}:${color} tracking chip`).toBeGreaterThanOrEqual(4.5)
    }
  }
})

it('adapts to light, dark and mid-tone custom backgrounds without changing hue order', () => {
  for (const [backgroundHex, dark] of [
    ['#ffffff', false], ['#1f1f1f', true], ['#777777', false], ['#777777', true],
  ] as const) {
    const variables = graphLanePaletteCssVars(backgroundHex, dark)
    for (const key of graphLaneKeys) {
      expect(variables[`--c-graph-${key}`]).toMatch(/^#[0-9a-f]{6}$/i)
      expect(contrast(luminance(backgroundHex), luminance(variables[`--c-graph-${key}`]))).toBeGreaterThanOrEqual(3)
    }
  }
})

it('reads the foreground for each of the ten active theme lanes', () => {
  const colors = [
    '#a00000', '#a76600', '#887000', '#087e35', '#00727d',
    '#164bb1', '#8a2999', '#d9b38c', '#e0a0c0', '#9aa0ff',
  ]
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({
    getPropertyValue: (property: string) => colors[gitLaneKeys.findIndex(key => property === `--c-graph-${key}`)] ?? '',
  }))
  try {
    expect(readGitLaneForegrounds()).toEqual(colors.map(gitLaneForeground))
  } finally {
    vi.unstubAllGlobals()
  }
})

it('reads contrast colors from the active theme success and warning tokens', () => {
  const colors = { '--c-success': '#2f7d55', '--c-warning': '#9a6b1f' }
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (property: string) => colors[property as keyof typeof colors] ?? '' }))
  try {
    expect(readGitTrackingForegrounds()).toEqual({
      ahead: gitLaneForeground(colors['--c-success']),
      behind: gitLaneForeground(colors['--c-warning']),
    })
  } finally {
    vi.unstubAllGlobals()
  }
})
