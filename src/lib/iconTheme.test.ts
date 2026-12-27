import { expect, it } from 'vitest'
import { ICON_PREVIEW_FILES, ICON_SET_ORDER, ICON_SETS } from '../assets/fileIcons.generated'
import { resolveIconName } from './iconTheme'

it.each(ICON_SET_ORDER)('keeps %s samples available before loading the rest of the sprite', async id => {
  const set = ICON_SETS[id]
  const samples = ICON_PREVIEW_FILES.map(file => resolveIconName(file.name, !!file.isDir, !!file.isOpen, id))
  expect(new Set(Object.keys(set.preview))).toEqual(new Set(samples))
  const { default: rest } = await set.load()
  const symbols = { ...set.preview, ...rest }
  expect(Object.keys(symbols)).toHaveLength(Object.keys(set.preview).length + Object.keys(rest).length)
  const mapped = [set.defaultFile, set.defaultFolder, set.defaultFolderOpen,
    ...[set.ext, set.names, set.folder, set.folderOpen].flatMap(map => Object.values(map))]
  expect(mapped.filter(key => !symbols[key])).toEqual([])
})
