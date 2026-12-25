import { describe, expect, it } from 'vitest'
import { resolveFileOpenDestination, routeDroppedPaths } from './fileOpen'

describe('file-open routing', () => {
  it('opens a file inside the deepest already-open workspace without changing roots', () => {
    expect(resolveFileOpenDestination('/repo/packages/app/src/main.ts', [
      { id: '/repo' },
      { id: '/repo/packages/app' },
    ])).toEqual({ kind: 'workspace', root: '/repo/packages/app', rel: 'src/main.ts' })
  })

  it('routes a standalone file as an external tab instead of opening its parent directory', () => {
    expect(resolveFileOpenDestination('/outside/notes.md', [{ id: '/repo' }])).toEqual({
      kind: 'external',
      path: '/outside/notes.md',
    })
  })

  it('keeps dropping a directory as the workspace-open gesture', () => {
    expect(routeDroppedPaths([
      { path: '/outside/first.txt', isDir: false },
      { path: '/outside/project', isDir: true },
    ])).toEqual({ attach: [], open: '/outside/first.txt', workspace: '/outside/project', refused: [] })
  })
})

describe('native drop routing', () => {
  it('attaches a file dropped on a chat composer and opens no tab', () => {
    expect(routeDroppedPaths([
      { path: '/Users/me/Downloads/doc.md', isDir: false },
    ], 'chat')).toEqual({ attach: ['/Users/me/Downloads/doc.md'], open: null, workspace: null, refused: [] })
  })

  it('attaches every file in a multi-file drop, since the composer holds a list', () => {
    expect(routeDroppedPaths([
      { path: '/a.md', isDir: false },
      { path: '/b.md', isDir: false },
    ], 'chat').attach).toEqual(['/a.md', '/b.md'])
  })

  it('refuses a folder on a chat instead of replacing the workspace behind the drop', () => {
    expect(routeDroppedPaths([
      { path: '/Users/me/project', isDir: true },
      { path: '/a.md', isDir: false },
    ], 'chat')).toEqual({ attach: ['/a.md'], open: null, workspace: null, refused: ['/Users/me/project'] })
  })

  it('opens the first file and leaves the rest unopened when no chat claimed the drop', () => {
    expect(routeDroppedPaths([
      { path: '/a.md', isDir: false },
      { path: '/b.md', isDir: false },
    ])).toEqual({ attach: [], open: '/a.md', workspace: null, refused: [] })
  })

  it('opens nothing when the drop held only paths that failed their info check', () => {
    expect(routeDroppedPaths([])).toEqual({ attach: [], open: null, workspace: null, refused: [] })
  })
})

it('ignores extended prefix length when choosing a nested Windows workspace', () => {
  expect(resolveFileOpenDestination('C:/Work/ui/test.ts', [{ id: '//?/C:/Work' }, { id: 'C:/Work/ui' }]))
    .toEqual({ kind: 'workspace', root: 'C:/Work/ui', rel: 'test.ts' })
})
