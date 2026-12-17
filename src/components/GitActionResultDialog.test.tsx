// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/clipboard', () => ({ copyText: vi.fn() }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import { GitActionResultDialog } from './GitActionResultDialog'

afterEach(cleanup)

it('waits for the running action and keeps manual stop out of the result dialog', () => {
  render(
    <GitActionResultDialog
      execution={{ id: 'execution', name: 'Release', status: 'running', output: 'working' }}
      onClose={vi.fn()}
    />,
  )

  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true')
  expect(screen.getByText('git.actions.resultRunning')).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'common.close' }).every(button => button.hasAttribute('disabled'))).toBe(true)
  expect(screen.queryByRole('button', { name: 'git.actions.stop' })).toBeNull()
})
