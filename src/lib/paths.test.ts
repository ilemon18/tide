import { expect, it } from 'vitest'
import { relFromAbsolute } from './paths'

it('matches Windows drive and extended paths without changing the selected file name', () => {
  expect(relFromAbsolute('C:/Work', 'c:\\Work\\Src\\File.ts')).toBe('Src/File.ts')
  expect(relFromAbsolute('//?/C:/Work', 'C:/Work/File.ts')).toBe('File.ts')
  expect(relFromAbsolute('//server/share', '//?/UNC/server/share/My File')).toBe('My File')
})

it('rejects traversal, device paths and sibling roots without folding case-sensitive directories', () => {
  expect(relFromAbsolute('C:/Work', 'C:/Work/../other')).toBeNull()
  expect(relFromAbsolute('C:/Work', '//./C:/Work/file')).toBeNull()
  expect(relFromAbsolute('C:/Work', 'C:/Work2/file')).toBeNull()
  expect(relFromAbsolute('C:/Work', 'C:/work/file')).toBeNull()
  expect(relFromAbsolute('/Project', '/project/file')).toBeNull()
})
