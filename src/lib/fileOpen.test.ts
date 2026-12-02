import { describe, expect, it } from 'vitest'
import { chooseDroppedPath, resolveFileOpenDestination } from './fileOpen'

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

  it('opens only the first dropped file when the drop has no directory', () => {
    expect(chooseDroppedPath([
      { path: '/outside/first.txt', isDir: false },
      { path: '/outside/second.txt', isDir: false },
    ])).toEqual({ path: '/outside/first.txt', isDir: false })
  })

  it('keeps dropping a directory as the workspace-open gesture', () => {
    expect(chooseDroppedPath([
      { path: '/outside/first.txt', isDir: false },
      { path: '/outside/project', isDir: true },
    ])).toEqual({ path: '/outside/project', isDir: true })
  })
})
