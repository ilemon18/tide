import { graphLaneKeys } from '../theme/graphPalette'

/** Ten Catppuccin-derived graph colors, shared by paths and branch badges. */
export const gitLaneKeys = graphLaneKeys

export function gitLaneColor(lane: number) {
  const index = ((lane % gitLaneKeys.length) + gitLaneKeys.length) % gitLaneKeys.length
  return `var(--c-graph-${gitLaneKeys[index]})`
}

/** Choose black or white foreground for a filled graph badge with readable contrast. */
export function gitLaneForeground(color: string) {
  const hex = color.trim().replace(/^#/, '')
  if (!/^(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(hex)) return 'var(--c-accent-fg)'
  const normalized = hex.length === 3 ? [...hex].map(channel => channel + channel).join('') : hex
  const linear = (value: number) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  const values = [0, 2, 4].map(offset => linear(parseInt(normalized.slice(offset, offset + 2), 16) / 255))
  const luminance = values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722
  return luminance > 0.179 ? '#000000' : '#ffffff'
}

export function readGitLaneForegrounds() {
  const style = getComputedStyle(document.documentElement)
  return gitLaneKeys.map(key => gitLaneForeground(style.getPropertyValue(`--c-graph-${key}`)))
}

/** Pick readable foregrounds for the theme's solid success/warning tracking chips. */
export function readGitTrackingForegrounds() {
  const style = getComputedStyle(document.documentElement)
  return {
    ahead: gitLaneForeground(style.getPropertyValue('--c-success')),
    behind: gitLaneForeground(style.getPropertyValue('--c-warning')),
  }
}
