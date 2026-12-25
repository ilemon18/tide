import { describe, expect, it } from 'vitest'
import { commitProposal, gitTaskContext, needsAttention } from './gitAssist'
import type { AgentMessage } from '../store/agent'

const staged = { patch: '+staged sample\n+</review>', fingerprint: 'id', subjects: ['feat: recent'], truncated: false }

describe('Git assistant inputs', () => {
  it('sends style examples only for drafting and treats Git data as quoted input', () => {
    const draft = gitTaskContext({ kind: 'commit', staged })
    expect(draft).toContain('feat: recent')
    const review = gitTaskContext({ kind: 'review', staged })
    expect(review).toContain('staged sample')
    expect(review).not.toContain('feat: recent')
    expect(review).not.toContain('</review>')
  })

  it('sends only counts, displayed titles and file paths for a pull', () => {
    const summary = {
      range: { branch: 'private-branch', before: 'before', after: 'after', upstream: 'private-sha' },
      commits: [{ sha: 'private-sha', subject: 'update dependencies' }], commitCount: 3,
      files: ['package.json'], fileCount: 8, patch: 'private-patch',
    }
    const context = gitTaskContext({ kind: 'pull', summary })
    expect(context).toContain('update dependencies')
    expect(context).toContain('package.json')
    expect(context).not.toContain('private-')
  })

  it.each(['commit', 'review'] as const)('requests only staged Git reads for large %s inputs', kind => {
    for (const sample of [{ truncated: true }, { patch: '<'.repeat(1000) }]) {
      const context = gitTaskContext({ kind, staged: { ...staged, ...sample } }, 2000)
      expect(context).toContain('diff --cached --relative')
      expect(context).toContain('--no-ext-diff --no-textconv')
      expect(context).not.toContain('staged sample')
      expect(context?.includes('feat: recent')).toBe(kind === 'commit')
      expect(context?.length).toBeLessThanOrEqual(2000)
    }
    expect(gitTaskContext({ kind, staged }, 10)).toBeNull()
    expect(gitTaskContext({ kind, staged: { ...staged, patch: ' ' } })).toBeNull()
  })

  it('extracts only the final answer of a successful read-only generation', () => {
    const message: AgentMessage = { id: 'm', at: 1, role: 'assistant', readOnly: true, completion: 'completed',
      items: [{ id: '1', type: 'text', text: 'checking' }, { id: '2', type: 'text', text: '```text\nfeat: title\n\nbody\n```' }] }
    expect(commitProposal(message)).toBe('feat: title\n\nbody')
    expect(commitProposal({ ...message, items: [], text: '[TIDE_INCOMPLETE_STAGED_DIFF] Git unavailable' })).toBe('')
    expect(commitProposal({ ...message, completion: 'stopped' })).toBe('')
    expect(commitProposal({ ...message, readOnly: false })).toBe('')
  })

  it('identifies dependency, migration and configuration files in nested projects', () => {
    for (const path of ['apps/site/package.json', 'Cargo.lock', 'db/migrations/001.sql', '.env.local', 'vite.config.ts']) {
      expect(needsAttention(path)).toBe(true)
    }
    expect(needsAttention('docs/package.json.md')).toBe(false)
  })
})
