// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { useVoiceInput } from '../lib/useVoiceInput'
import { AgentVoiceInput } from './AgentVoiceInput'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api: {}, errorText: String }))
vi.mock('../store/ui', () => ({ useUi: {} }))
vi.mock('./Icon', () => ({ Icon: () => null }))

afterEach(cleanup)

function session(state: ReturnType<typeof useVoiceInput>['state']) {
  return {
    state, cancel: vi.fn(), finish: vi.fn(), setup: vi.fn(), manual: vi.fn(),
    start: vi.fn(async () => {}),
  }
}

it('shows recording time and model, then finishes without inserting the preview', () => {
  const voice = session({ phase: 'recording', ms: 62000, model: 'demo', preview: 'draft' })
  render(<AgentVoiceInput voice={voice} />)
  expect(screen.getByRole('timer').textContent).toContain('01:02')
  expect(screen.getByText('demo')).toBeTruthy()
  expect(screen.getByText('draft')).toBeTruthy()
  expect(screen.queryByText('voice.insert')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'voice.finish' }))
  expect(voice.finish).toHaveBeenCalledOnce()
})

it('distinguishes retrying retained audio from starting another recording', () => {
  const record = vi.fn()
  const voice = session({ phase: 'failed', retry: true })
  const view = render(<AgentVoiceInput voice={voice} onRecord={record} />)
  fireEvent.click(screen.getByText('voice.retry'))
  expect(voice.start).toHaveBeenCalledWith(true)
  expect(record).not.toHaveBeenCalled()
  const expired = session({ phase: 'failed', recordAgain: true })
  view.rerender(<AgentVoiceInput voice={expired} onRecord={record} />)
  expect(screen.queryByText('voice.retry')).toBeNull()
  fireEvent.click(screen.getByText('voice.record'))
  expect(record).toHaveBeenCalledOnce()
})

it('shows the final text before manual insertion when the draft changed', () => {
  const voice = session({ phase: 'ready', text: 'finished transcript' })
  render(<AgentVoiceInput voice={voice} />)
  expect(screen.getByText('finished transcript')).toBeTruthy()
  expect(voice.manual).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('voice.insert'))
  expect(voice.manual).toHaveBeenCalledOnce()
})
