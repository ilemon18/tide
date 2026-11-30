// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('../i18n', () => ({ currentLocale: () => 'en' }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
import { GitGraphFiles } from './GitGraphFiles'
beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('opens files from folder rows, supports collapse, and bounds rendered list rows', () => {
  const files = Array.from({ length: 600 }, (_, index) => ({ path: `src/file-${index}.ts`, status: 'M' }))
  const select = vi.fn()
  const view = render(<GitGraphFiles files={files} tree selected="src/file-0.ts" onSelect={select} />)
  fireEvent.click(screen.getByRole('treeitem', { name: 'file-1.tsM' }))
  expect(select).toHaveBeenCalledWith('src/file-1.ts')
  expect(screen.getAllByRole('treeitem').length).toBeLessThan(30)
  fireEvent.keyDown(screen.getByRole('treeitem', { name: 'src' }), { key: 'ArrowLeft' })
  expect(screen.getAllByRole('treeitem')).toHaveLength(1)
  view.rerender(<GitGraphFiles files={files} tree={false} selected="src/file-0.ts" onSelect={select} />)
  expect(screen.getAllByRole('listitem').length).toBeLessThan(30)
})
