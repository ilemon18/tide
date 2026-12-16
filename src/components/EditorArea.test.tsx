// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const tracker = vi.hoisted(() => ({ mounts: 0, unmounts: 0 }))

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
  expect(screen.getByTestId('editor-secondary')).toBeTruthy()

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

it('wraps each editor pane as a block card, orders tabs above crumbs, and reserves captions only at the right edge', () => {
  const view = render(<EditorArea {...props} />)
  const primary = view.container.querySelector('[data-group="primary"]')
  expect(primary?.classList.contains('tide-block')).toBe(true)
  expect(primary?.hasAttribute('data-caption-edge')).toBe(true)
  const children = [...(primary?.children ?? [])]
  const tabbar = children.find((node) => node.getAttribute('data-testid') === 'tabbar-primary')
  const header = children.find((node) => node.classList.contains('tide-editor-header'))
  expect(tabbar).toBeTruthy()
  expect(header).toBeTruthy()
  expect(children.indexOf(tabbar!)).toBeLessThan(children.indexOf(header!))

  act(() => {
    useTabs.setState({ splitOrientation: 'row' })
  })
  const panes = view.container.querySelectorAll('[data-group]')
  expect(panes).toHaveLength(2)
  expect([...panes].every((node) => node.classList.contains('tide-block'))).toBe(true)
  expect(panes[0]?.hasAttribute('data-caption-edge')).toBe(false)
  expect(panes[1]?.hasAttribute('data-caption-edge')).toBe(true)
  expect(panes[0]?.querySelector('.tide-editor-header')).toBeTruthy()
  expect(panes[1]?.querySelector('.tide-editor-header')).toBeNull()

  act(() => {
    useTabs.setState({ splitOrientation: 'column' })
  })
  const stacked = view.container.querySelectorAll('[data-group]')
  expect(stacked[0]?.hasAttribute('data-caption-edge')).toBe(true)
  expect(stacked[1]?.hasAttribute('data-caption-edge')).toBe(false)
  expect(stacked[0]?.querySelector('.tide-editor-header')).toBeTruthy()
  expect(stacked[1]?.querySelector('.tide-editor-header')).toBeNull()
})
