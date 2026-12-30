import { expect, it } from 'vitest'
import { highlightSide } from '../components/diffHighlight'
import { t } from '../i18n'
import { languageLabel, loadLanguage, resolveLang } from './languages'

it('shares the Lua language pack across file names and extension case', async () => {
  expect(resolveLang('main.lua')?.key).toBe('lua')
  expect(languageLabel('scripts/MAIN.LUA')).toBe('Lua')
  const lua = await loadLanguage('main.lua')
  expect(lua).not.toBeNull()
  expect(await loadLanguage('scripts/OTHER.LUA')).toBe(lua)
})

it('highlights Lua with the shared editor and diff syntax rules', async () => {
  const lines = [
    '-- comment',
    'local count = 42',
    '--[[',
    'return count',
    ']]',
    'local text = [[',
    'if true then',
    ']]',
    'print("Tide")',
    'print [[hello]]',
    'return math.pi',
  ]
  const tokens = await highlightSide('main.lua', lines)
  const classified = (line: number) =>
    tokens?.get(line)?.map(({ from, to, cls }) => [lines[line - 1].slice(from, to), cls])

  expect(classified(1)).toEqual([['-- comment', 'comment']])
  expect(classified(2)).toEqual(expect.arrayContaining([['local', 'keyword'], ['42', 'number']]))
  expect(classified(4)).toEqual([['return count', 'comment']])
  expect(classified(7)).toEqual([['if true then', 'string']])
  expect(classified(9)).toEqual(
    expect.arrayContaining([['print', 'function'], ['"Tide"', 'string']]),
  )
  expect(classified(10)).toContainEqual(['print', 'function'])
  expect(classified(11)).toContainEqual(['math.pi', 'variable'])
})

it('falls back to plain text for unknown extensions', async () => {
  expect(languageLabel('main.unknown')).toBe(t('editor.plainText'))
  expect(await loadLanguage('main.unknown')).toBeNull()
})
