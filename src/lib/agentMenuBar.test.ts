import { describe, expect, it } from 'vitest'
import {
  agentMenuBarSummary,
  agentMenuBarTaskDisplay,
  AGENT_MENU_BAR_SUMMARY_MAX,
  nextAgentMenuBarRevision,
} from './agentMenuBar'

describe('agent menu-bar task display', () => {
  const pasted = {
    id: 'p', kind: 'pasted-text' as const, label: 'Pasted', sourceRoot: '/repo', capturedAt: 1, text: 'Pasted brief',
  }

  it('uses the first visible user line and falls back to pasted text or the chat title', () => {
    expect(agentMenuBarSummary({ text: '\n  Review   auth flow\nignore this line', attachments: [] }, 'Chat title'))
      .toBe('Review auth flow')
    expect(agentMenuBarSummary({ text: '', attachments: [pasted] }, 'Chat'))
      .toBe('Pasted brief')
    expect(agentMenuBarSummary({ text: '   ', attachments: [] }, 'Chat title')).toBe('Chat title')
  })

  it('bounds summaries and carries the task display fields and revision', () => {
    const summary = agentMenuBarSummary({ text: 'x'.repeat(AGENT_MENU_BAR_SUMMARY_MAX + 20), attachments: [] })
    expect(Array.from(summary)).toHaveLength(AGENT_MENU_BAR_SUMMARY_MAX)
    expect(summary.endsWith('…')).toBe(true)
    expect(agentMenuBarTaskDisplay('task-1', { text: 'Fix login', attachments: [] }, '', 'ds-web', 42)).toEqual({
      id: 'task-1',
      summary: 'Fix login',
      projectName: 'ds-web',
      title: 'Fix login',
      revision: 42,
    })
  })

  it('issues strictly increasing revisions for close ordering', () => {
    const first = nextAgentMenuBarRevision()
    const second = nextAgentMenuBarRevision()
    expect(second).toBeGreaterThan(first)
  })
})
