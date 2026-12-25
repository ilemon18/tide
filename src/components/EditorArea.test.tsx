// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const tracker = vi.hoisted(() => ({ mounts: 0, unmounts: 0, renders: 0 }))

// A minimal reactive tabs store: only the layout fields EditorArea reads are needed here.
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  const groups = [{ id: 'primary', activeId: null, order: [] }]
  return {
    useTabs: create(() => ({
      splitOrientation: null,
      splitRatio: 0.5,
      setSplitRatio: () => {},
      activeGroupId: 'primary',
      tabs: [],
      groups,
    })),
  }
})
vi.mock('../store/workspace', () => ({
  useWorkspace: (select: (state: { roots: unknown[] }) => unknown) => select({ roots: [] }),
}))
vi.mock('../editor/viewRef', () => ({ setFocusedGroup: () => {} }))
vi.mock('./TabBar', () => ({
  TabBar: ({ groupId }: { groupId: string }) => <div data-testid={`tabbar-${groupId}`} />,
}))
vi.mock('./ActiveBreadcrumbs', () => ({
  ActiveBreadcrumbs: () => <header className="tide-editor-header h-7" />,
}))
vi.mock('./SearchBar', () => ({ SearchBar: () => null }))
vi.mock('./Splitter', () => ({ Splitter: () => null }))
vi.mock('./TideMark', () => ({ TideMark: () => null }))
vi.mock('./Welcome', () => ({ Welcome: () => null }))
vi.mock('./EditorHost', async () => {
  const { useEffect } = await import('react')
  return {
    EditorHost: ({ groupId }: { groupId: string }) => {
      tracker.renders += 1
      useEffect(() => {
        if (groupId !== 'primary') return
        tracker.mounts += 1
        return () => {
          tracker.unmounts += 1
        }
      }, [groupId])
      return <div data-testid={`editor-${groupId}`} />
    },
  }
})

import { EditorArea } from './EditorArea'
import { useTabs } from '../store/tabs'

const props = { searchOpen: false, searchFocus: 0, onCloseSearch: () => {} }

afterEach(() => {
  cleanup()
  act(() => {
    useTabs.setState({ splitOrientation: null })
  })
})

it('keeps the primary editor mounted while a split opens, flips and collapses', () => {
  tracker.mounts = 0
  tracker.unmounts = 0
  const view = render(<EditorArea {...props} />)
  expect(tracker.mounts).toBe(1)
  expect(screen.getByTestId('editor-primary')).toBeTruthy()
  expect(screen.queryByTestId('editor-secondary')).toBeNull()

  act(() => {
    useTabs.setState({ splitOrientation: 'row' })
  })
  expect(tracker.mounts).toBe(1)
  expect(tracker.unmounts).toBe(0)
  const secondary = screen.getByTestId('editor-secondary')
  const renders = tracker.renders
  act(() => useTabs.setState({ splitRatio: 0.65 }))
  expect(tracker.renders).toBe(renders)
  view.rerender(<EditorArea {...props} zoomedPane="secondary" />)
  view.rerender(<EditorArea {...props} zoomedPane="primary" />)
  view.rerender(<EditorArea {...props} />)
  expect(screen.getByTestId('editor-secondary')).toBe(secondary)
  expect(tracker.unmounts).toBe(0)

  act(() => {
    useTabs.setState({ splitOrientation: 'column' })
  })
  expect(tracker.unmounts).toBe(0)
  expect(screen.getByTestId('editor-secondary')).toBeTruthy()

  act(() => {
    useTabs.setState({ splitOrientation: null })
  })
  expect(tracker.unmounts).toBe(0)
  expect(screen.getByTestId('editor-primary')).toBeTruthy()
  expect(screen.queryByTestId('editor-secondary')).toBeNull()

  view.unmount()
  expect(tracker.unmounts).toBe(1)
})
