// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { GitActionsDialog } from './GitActionsDialog'

describe('GitActionsDialog', () => {
  it('edits the action list without a run button or output history', () => {
    const markup = renderToStaticMarkup(<GitActionsDialog root="/repo" config={{ revision: 'rev-1', actions: [{ id: 'cleanup', name: 'Cleanup', command: 'git gc' }] }} onSaved={vi.fn()} onClose={vi.fn()} />)

    expect(markup).toContain('aria-label="Actions"')
    expect(markup).toContain('git gc')
    expect(markup).not.toContain('>Run<')
    expect(markup).not.toContain('Command output')
  })
})
