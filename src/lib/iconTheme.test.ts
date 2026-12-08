import { expect, it } from 'vitest'
import { ICON_SET_ORDER, ICON_SETS } from '../assets/fileIcons.generated'
import {
  DEFAULT_ICON_THEME,
  ICON_THEME_OPTIONS,
  isIconThemeId,
  resolveIconName,
} from './iconTheme'

const SAMPLES = [
  ['index.ts', false, false],
  ['styles.css', false, false],
  ['README.md', false, false],
  ['package.json', false, false],
  ['notes.txt', false, false],
  ['src', true, true],
] as const

it('exposes six icon sets plus the hidden option', () => {
  expect(ICON_SET_ORDER).toEqual(['material', 'minimal', 'vscode', 'catppuccin', 'devicon', 'fluent'])
  expect(ICON_THEME_OPTIONS.map((option) => option.id)).toEqual([...ICON_SET_ORDER, 'none'])
  expect(DEFAULT_ICON_THEME).toBe('material')
  expect(isIconThemeId('none')).toBe(true)
  expect(isIconThemeId('future-set')).toBe(false)
})

it.each(ICON_SET_ORDER)('%s has resolvable defaults and sample file types', (id) => {
  const set = ICON_SETS[id]
  expect(set.mono).toBeTypeOf('boolean')
  for (const icon of [set.defaultFile, set.defaultFolder, set.defaultFolderOpen]) {
    expect(set.sprite[icon], `${id}:${icon}`).toBeTruthy()
    expect(set.viewBoxes[icon], `${id}:${icon} viewBox`).toBeTruthy()
  }
  for (const [name, isDir, isOpen] of SAMPLES) {
    const icon = resolveIconName(name, isDir, isOpen, id)
    expect(set.sprite[icon], `${id}:${name} -> ${icon}`).toBeTruthy()
    expect(set.viewBoxes[icon], `${id}:${name} -> ${icon} viewBox`).toBeTruthy()
  }
})
