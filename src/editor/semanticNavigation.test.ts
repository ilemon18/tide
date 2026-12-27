import { expect, it } from 'vitest'
import { semanticLocations, type NavigationRequest } from './semanticNavigation'

function request(source: string, name: string): NavigationRequest {
  return {
    root: '/repo', rel: 'src/main.ts', position: source.lastIndexOf(name), definition: true,
    files: new Map([['src/main.ts', source]]), imports: new Map(),
  }
}

it('resolves a renamed import and follows its uses without matching unrelated text', () => {
  const query = request("import { run as start } from './tools'\n// start\nstart()", 'start')
  query.files.set('src/tools.ts', 'export function run() {}')
  query.files.set('src/other.ts', "import { run } from './tools'\nrun()")
  expect(semanticLocations(query)).toMatchObject([{ rel: 'src/tools.ts', line: 1, column: 17, length: 3 }])
  const hits = semanticLocations({ ...query, definition: false })
  expect(hits.some(hit => hit.rel === 'src/other.ts' && hit.line === 2)).toBe(true)
  expect(hits.some(hit => hit.rel === query.rel && hit.line === 2)).toBe(false)
})

it('resolves the selected property and excludes shadowed declarations', () => {
  const query = request('const run = 1\nconst obj = { run: 2 }\nobj.run', 'run')
  expect(semanticLocations(query)).toMatchObject([{ line: 2, column: 15 }])
  const nested = request('const x = 0\nfunction f(x: number) { return x }\nx', 'x')
  expect(semanticLocations({ ...nested, definition: false }).map(hit => hit.line)).toEqual([1, 3])
})

it('uses explicit module resolutions from the workspace and UTF-16 editor offsets', () => {
  const query = request("import { value } from 'custom'\nvalue", 'value')
  query.imports.set('src/main.ts\0custom', 'src/config.ts')
  query.files.set('src/config.ts', '/*🌊*/ export const value = 2')
  expect(semanticLocations(query)).toMatchObject([{ rel: 'src/config.ts', column: 21 }])
})
