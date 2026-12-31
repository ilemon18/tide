// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { readLayout, saveLayout, useWorkspaceLayout } from './workspaceLayout'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'

vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ sidebarWidth: 220, sidebarVisible: true, panelHeight: 240, activityBarGitVisible: true })) }
})
vi.mock('../store/tabs', async () => {
  const { create } = await import('zustand')
  return { useTabs: create(set => ({ splitOrientation: null, splitRatio: 0.5,
    setSplitRatio: (splitRatio: number) => set({ splitRatio }) })) }
})
vi.mock('../store/ui', async () => {
  const { create } = await import('zustand')
  return { useUi: create(set => ({ activityView: 'explorer',
    setActivityView: (activityView: string) => set({ activityView }) })) }
})

afterEach(() => {
  localStorage.clear()
  useSettings.setState({ gitEnabled: true })
})

it('flushes pending geometry to the previous project and restores a later split', () => {
  const view = renderHook((root: string) => useWorkspaceLayout(root), { initialProps: '/a' })
  act(() => {
    useSettings.setState({ sidebarWidth: 310, sidebarVisible: false, panelHeight: 400 })
    useUi.getState().setActivityView('git')
    useTabs.setState({ splitOrientation: 'row', splitRatio: 0.65 })
    view.result.current[1](480)
  })
  useTabs.setState({ splitOrientation: null })
  view.rerender('/b')
  expect(useSettings.getState().sidebarWidth).toBe(220)
  expect(view.result.current[0]).toBe(380)
  useSettings.setState({ sidebarWidth: 260 })
  view.rerender('/a')
  expect(useSettings.getState()).toMatchObject({ sidebarWidth: 310, sidebarVisible: false, panelHeight: 400 })
  expect(useUi.getState().activityView).toBe('git')
  expect(view.result.current[0]).toBe(480)
  useTabs.setState({ splitOrientation: 'row', splitRatio: 0.5 })
  expect(useTabs.getState().splitRatio).toBe(0.65)
  view.unmount()
})

it('restores the explorer instead of disabled Git while keeping the activity bar preference', () => {
  saveLayout('/repo', { sidebarWidth: 220, sidebarVisible: true, panelHeight: 240, historyWidth: 380, activity: 'git' })
  useSettings.setState({ gitEnabled: false, activityBarGitVisible: true })
  const view = renderHook(() => useWorkspaceLayout('/repo'))
  expect(useUi.getState().activityView).toBe('explorer')
  expect(useSettings.getState().activityBarGitVisible).toBe(true)
  view.unmount()
})

it('bounds saved layouts and handles malformed storage', () => {
  const initial = { sidebarWidth: 220, sidebarVisible: true, panelHeight: 240, historyWidth: 380, activity: 'explorer' as const }
  localStorage.setItem('tide.workspace.layouts.v1', '{')
  expect(readLayout('0', initial)).toEqual(initial)
  for (let i = 0; i < 33; i++) saveLayout(String(i), { ...initial, sidebarWidth: 999 })
  expect(readLayout('0', initial)).toEqual(initial)
  expect(readLayout('32', initial).sidebarWidth).toBe(560)
})
