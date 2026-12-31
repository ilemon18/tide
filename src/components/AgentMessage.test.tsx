// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../store/agent'
import { en } from '../i18n/messages/en'

const { resolvePlanAction, answerQuestion, forkChatFrom, toast } = vi.hoisted(() => ({
  resolvePlanAction: vi.fn(), answerQuestion: vi.fn(), forkChatFrom: vi.fn(), toast: vi.fn(),
}))
vi.mock('../store/agent', () => ({ useAgent: Object.assign((select: (state: unknown) => unknown) => select({ running: {}, chats: {} }), { getState: () => ({ resolvePlanAction, answerQuestion, forkChatFrom }) }) }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({}) } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ setActiveRoot: vi.fn() }) } }))
vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => ({ sidebarVisible: true, gitEnabled: true })) }
})
vi.mock('../store/git', () => ({
  useGit: Object.assign(
    (select: (state: { busy: string | null; statuses: Record<string, { head?: string }> }) => unknown) => select({ busy: null, statuses: {} }),
    { getState: () => ({}) },
  ),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast }) } }))
const { openLinkInBrowser } = vi.hoisted(() => ({ openLinkInBrowser: vi.fn() }))
vi.mock('../lib/actions', () => ({ revealInExplorer: vi.fn(), openLinkInBrowser }))
vi.mock('../i18n', () => ({
  currentLocale: () => 'en',
  // Surface interpolation only for the activity summary; every other key stays bare as before.
  useT: () => (key: string, params?: Record<string, string | number>) =>
    params && key.startsWith('agent.activitySummary.')
      ? `${key}(${Object.values(params).join(',')})` : key,
}))
vi.mock('./AgentMarkdown', () => ({
  AgentMarkdown: ({ text, root }: { text: string; root?: string }) => <div data-root={root}>{text}</div>,
}))
vi.mock('./AgentTags', () => ({ CommandChip: () => null, SkillChip: () => null }))
vi.mock('./CopyButton', () => ({ CopyButton: ({ text, getText, className, label }: {
  text?: string; getText?: () => string; className: string; label: string
}) =>
  label === 'agent.reply.copy'
    ? <button data-testid="reply-copy" type="button" aria-label={label} className={className} />
    : label === 'agent.copy.userTurn' || label === 'agent.copy.logs'
      ? <button data-testid={label === 'agent.copy.userTurn' ? 'user-copy' : 'log-copy'}
        aria-label={label} data-copy={getText ? getText() : text} className={className} /> : null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { AssistantMessage, UserMessage, groupActivity, serializeAssistantMessage, serializeUserMessage, toolCommand, toolPreview } from './AgentMessage'
import { pasteToken } from '../lib/agentPaste'

const planMessage = (resolved = false): AgentMessage => ({
  id: 'reply', role: 'assistant', at: 1, readOnly: true,
  items: [
    { id: 'text', type: 'text', text: 'The agreed plan' },
    { id: 'choice', type: 'plan', text: '', resolved },
  ],
})
const view = (message = planMessage(), running = false) => (
  <AssistantMessage chatId="chat" providerLabel="Codex" message={message} running={running} pendingQuestionId={null} />
)
beforeEach(() => {
  resolvePlanAction.mockReset(); resolvePlanAction.mockResolvedValue(true)
  answerQuestion.mockReset(); answerQuestion.mockResolvedValue(true)
  forkChatFrom.mockReset(); toast.mockReset()
})
afterEach(cleanup)

it('shows a turn change summary before the completion line and only undoes the latest reply', () => {
  const message: AgentMessage = {
    id: 'reply', role: 'assistant', at: 1, completion: 'completed',
    items: [{ id: 'text', type: 'text', text: 'Done' }],
    changes: {
      snapshot: { worktree: 'tree-start', afterWorktree: 'tree-end', index: 'index', afterIndex: 'index' },
      files: [{ path: 'src/a.ts', status: 'M', additions: 1, deletions: 2, binary: false }],
      additions: 1, deletions: 2, truncated: false,
    },
  }
  const { container, rerender } = render(
    <AssistantMessage chatId="chat" providerLabel="Codex" message={message} running={false} pendingQuestionId={null} latest />,
  )
  const card = container.querySelector('[data-agent-changes="reply"]')
  const status = container.querySelector('[role="status"]')
  expect(card).toBeTruthy()
  expect(status).toBeTruthy()
  expect(card!.compareDocumentPosition(status!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByText('agent.changes.revert')).toBeTruthy()

  // Still streaming: the turn has not finished, so its undo must not be clickable yet
  rerender(<AssistantMessage chatId="chat" providerLabel="Codex" message={message} running pendingQuestionId={null} latest />)
  expect(screen.queryByText('agent.changes.revert')).toBeNull()

  rerender(<AssistantMessage chatId="chat" providerLabel="Codex" message={message} running={false} pendingQuestionId={null} latest={false} />)
  expect(screen.queryByText('agent.changes.revert')).toBeNull()
})

it('labels user turns above their content without adding the label to copied text', () => {
  const message: AgentMessage = { id: 'user', role: 'user', at: 1, text: 'Keep my spacing  \nNext line' }
  render(<UserMessage chatId="chat" root="/repo" message={message} />)
  const copy = screen.getByTestId('user-copy')
  const label = screen.getByText('agent.you')
  expect(label.compareDocumentPosition(screen.getByText(/Keep my spacing/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(copy.getAttribute('data-copy')).toBe(message.text)
})

it('shows copy, fork, send time and the user label', () => {
  const at = new Date(2026, 10, 17, 17, 1).getTime()
  const message: AgentMessage = { id: 'user', role: 'user', at, text: '测试' }
  const { container } = render(<UserMessage chatId="chat" root="/repo" message={message} />)
  expect(screen.getByTestId('user-copy')).toBeTruthy()
  const time = container.querySelector('time')!
  expect(screen.getByRole('button', { name: 'agent.fork.userTurn' })).toBeTruthy()
  expect(screen.getByText('agent.you')).toBeTruthy()
  expect(screen.getByText('测试')).toBeTruthy()
  expect(time.getAttribute('dateTime')).toBe(new Date(at).toISOString())
  expect(time.textContent).toContain('Nov 17, 17:01')
})

it('omits the send time when the stored user-message timestamp is invalid', () => {
  const message: AgentMessage = { id: 'user', role: 'user', at: Number.NaN, text: 'No time' }
  const { container } = render(<UserMessage chatId="chat" root="/repo" message={message} />)
  expect(container.querySelector('time')).toBeNull()
  expect(screen.getByRole('button', { name: 'agent.fork.userTurn' })).toBeTruthy()
})

it('forks from the selected user message and prevents repeat clicks while opening', async () => {
  let finish!: (id: string | null) => void
  forkChatFrom.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const message: AgentMessage = { id: 'user', role: 'user', at: 1, text: 'Fork me' }
  render(<UserMessage chatId="chat" root="/repo" message={message} />)
  const fork = screen.getByRole('button', { name: 'agent.fork.userTurn' }) as HTMLButtonElement

  fireEvent.click(fork)
  expect(forkChatFrom).toHaveBeenCalledWith('chat', 'user')
  expect(fork.disabled).toBe(true)

  await act(async () => { finish('forked') })
  expect(fork.disabled).toBe(false)
  expect(toast).not.toHaveBeenCalled()
})

it('reports when a user-message fork cannot open', async () => {
  forkChatFrom.mockResolvedValueOnce(null)
  const message: AgentMessage = { id: 'user', role: 'user', at: 1, text: 'Fork me' }
  render(<UserMessage chatId="chat" root="/repo" message={message} />)

  fireEvent.click(screen.getByRole('button', { name: 'agent.fork.userTurn' }))
  await act(async () => {})
  expect(toast).toHaveBeenCalledWith('agent.reply.failed', 'error')
})

it('renders pasted snapshots inline and copies their body in place', () => {
  const attachment = { id: 'paste-1', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'pasted body', label: 'Pasted text' }
  const message: AgentMessage = { id: 'user', role: 'user', at: 1,
    text: `Before ${pasteToken(attachment.id)} after`, attachments: [attachment] }
  const { container } = render(<UserMessage chatId="chat" root="/repo" message={message} />)
  expect(screen.getByText('agent.context.pastedText')).toBeTruthy()
  expect(container.textContent).toContain('Before')
  expect(container.textContent).toContain('after')
  expect(screen.getByTestId('user-copy').getAttribute('data-copy')).toBe('Before pasted body after')
  expect(serializeUserMessage(message)).toBe('Before pasted body after')
})

it.each(['Codex', 'Claude Code', 'custom-agent'])('uses %s for the expandable output title and retains raw output copy', providerLabel => {
  const message: AgentMessage = { id: 'reply', role: 'assistant', at: 1,
    items: [{ id: 'log', type: 'log', text: 'Provider diagnostics\nSecond line' }] }
  const { container, rerender } = render(
    <AssistantMessage chatId="chat" providerLabel={providerLabel} message={message} running={false} pendingQuestionId={null} />,
  )
  expect(container.querySelector('summary')?.textContent).toBe(providerLabel)
  expect(screen.queryByText('agent.logs')).toBeNull()
  const details = container.querySelector('details')!
  details.open = true
  const streamed = { ...message, items: [{ ...message.items![0], text: 'More diagnostics' }] }
  rerender(<AssistantMessage chatId="chat" providerLabel={providerLabel} message={streamed} running={false} pendingQuestionId={null} />)
  expect(container.querySelector('details')).toBe(details)
  expect(details.open).toBe(true)
  expect(container.querySelector('pre')?.textContent).toBe('More diagnostics')
  expect(screen.getByTestId('log-copy').getAttribute('data-copy')).toBe('More diagnostics')
  expect(serializeAssistantMessage(streamed)).toBe('More diagnostics')
})

it('preserves the live status when streaming updates or inserts content blocks', () => {
  const message: AgentMessage = { id: 'reply', role: 'assistant', at: 1, items: [
    { id: 'text', type: 'text', text: 'Starting' },
  ] }
  const { rerender } = render(view(message, true))
  const status = screen.getByRole('status')
  const streamed: AgentMessage = { ...message, items: [
    { id: 'text', type: 'text', text: 'Starting to inspect' },
    { id: 'tool', type: 'tool', text: '', title: 'Read', detail: 'src/main.ts', status: 'running' },
    { id: 'after', type: 'text', text: 'Continuing' },
  ] }
  rerender(view(streamed, true))
  expect(screen.getByRole('status')).toBe(status)
  rerender(view({ ...streamed, completion: 'completed', completedAt: 1 }, false))
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows reply actions only after the turn stops running', () => {
  const message: AgentMessage = { id: 'reply', role: 'assistant', at: 1,
    items: [{ id: 'text', type: 'text', text: 'Working' }] }
  const { rerender } = render(view(message, true))
  expect(screen.queryByTestId('reply-copy')).toBeNull()
  rerender(view({ ...message, completion: 'completed', completedAt: 1, durationMs: 65_000 }, false))
  expect(screen.getByTestId('reply-copy')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByText('agent.completion.duration')).toBeTruthy()
})

it('passes the conversation workspace to text, reasoning and plan Markdown', () => {
  const message: AgentMessage = { id: 'reply', role: 'assistant', at: 1, items: [
    { id: 'text', type: 'text', text: 'Reply' },
    { id: 'thinking', type: 'thinking', text: 'Reasoning' },
    { id: 'plan', type: 'plan', text: 'Plan', resolved: true },
  ] }
  render(<AssistantMessage chatId="chat" providerLabel="Codex" root="/owning-repo" message={message} running={false} pendingQuestionId={null} />)
  for (const text of ['Reply', 'Reasoning', 'Plan']) expect(screen.getByText(text).getAttribute('data-root')).toBe('/owning-repo')
})

it('shows the plan once followed by three next actions and optional instructions', () => {
  render(view())
  expect(screen.getAllByText('The agreed plan')).toHaveLength(1)
  const buttons = [
    screen.getByRole('button', { name: 'agent.plan.implementCurrent' }),
    screen.getByRole('button', { name: 'agent.plan.implementFresh' }),
    screen.getByRole('button', { name: 'agent.plan.continuePlanning' }),
  ]
  expect(buttons).toHaveLength(3)
  const instructions = screen.getByRole('textbox', { name: 'agent.plan.instructions' })
  for (const button of buttons) {
    expect(button.compareDocumentPosition(instructions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }
})

it('keeps the official Codex option order wired to the matching persisted actions', async () => {
  const options = [
    ['agent.plan.implementCurrent', 'Yes, implement this plan', 'implement-current'],
    ['agent.plan.implementFresh', 'Yes, clear context and implement', 'implement-fresh'],
    ['agent.plan.continuePlanning', 'No, stay in Plan mode', 'continue-planning'],
  ] as const
  const { unmount } = render(view())
  expect(options.map(([key]) => screen.getByRole('button', { name: key }).textContent)).toEqual(options.map(([key]) => key))
  unmount()
  for (const [key, label, action] of options) {
    expect(en[key]).toBe(label)
    const card = render(view())
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: key })) })
    expect(resolvePlanAction).toHaveBeenLastCalledWith('chat', 'choice', action, '')
    card.unmount()
  }
})

it('sends refinement instructions, blocks duplicate clicks, and allows retry after rejection', async () => {
  let finish!: (accepted: boolean) => void
  resolvePlanAction.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve }))
  render(view())
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep the existing API' } })
  const continueButton = screen.getByRole('button', { name: /agent.plan.continuePlanning/ })
  fireEvent.click(continueButton)
  fireEvent.click(continueButton)
  expect(resolvePlanAction).toHaveBeenCalledTimes(1)
  expect(resolvePlanAction).toHaveBeenCalledWith('chat', 'choice', 'continue-planning', 'Keep the existing API')
  expect((continueButton as HTMLButtonElement).disabled).toBe(true)
  await act(async () => { finish(false) })
  expect((continueButton as HTMLButtonElement).disabled).toBe(false)
  await act(async () => { fireEvent.click(continueButton) })
  expect(resolvePlanAction).toHaveBeenCalledTimes(2)
})

it('disables actions while a turn runs and restores the saved resolved state', () => {
  const { rerender } = render(view(planMessage(), true))
  for (const key of ['agent.plan.implementCurrent', 'agent.plan.implementFresh', 'agent.plan.continuePlanning']) {
    expect((screen.getByRole('button', { name: key }) as HTMLButtonElement).disabled).toBe(true)
  }
  rerender(view(planMessage(true)))
  expect(screen.queryByRole('button', { name: 'agent.plan.implementCurrent' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.plan.implementFresh' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.plan.continuePlanning' })).toBeNull()
  expect(screen.getByText('agent.plan.resolved')).toBeTruthy()
})

const questionMessage = (multiSelect = false, answer?: string): AgentMessage => ({
  id: 'question-reply', role: 'assistant', at: 1, readOnly: true, planning: true,
  items: [{ id: 'question', type: 'question', text: '', complete: true, header: 'Scope', question: 'Which scope?',
    multiSelect, answer, options: [
      { label: 'Option A', description: 'First scope' },
      { label: 'Option B', description: 'Second scope' },
    ] }],
})
const questionView = (message = questionMessage(), running = false, pendingQuestionId: string | null = 'question') => (
  <AssistantMessage chatId="chat" providerLabel="Codex" message={message} running={running} pendingQuestionId={pendingQuestionId} />
)

it('offers a browser window for a link inside the question text', () => {
  const message = questionMessage()
  message.items![0].question = '需要登录才能读取 https://www.workbuddy.cn/space/d/x?ext2=copy_link ，要怎么办？'
  render(questionView(message))
  const button = screen.getByRole('button', { name: 'browser.openInWindow' })
  fireEvent.click(button)
  expect(openLinkInBrowser).toHaveBeenCalledWith('https://www.workbuddy.cn/space/d/x?ext2=copy_link')
})

it('omits the browser button when the question names no link', () => {
  render(questionView())
  expect(screen.queryByRole('button', { name: 'browser.openInWindow' })).toBeNull()
})

it('hides structured question options until streaming completes', async () => {
  const streaming = questionMessage()
  streaming.items![0].complete = false
  const { rerender } = render(questionView(streaming, true, null))
  expect(screen.getByText('Which scope?')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.question.submit' })).toBeNull()
  expect(answerQuestion).not.toHaveBeenCalled()

  rerender(questionView(questionMessage()))
  const option = screen.getByRole('radio', { name: /Option A/ }) as HTMLButtonElement
  const custom = screen.getByRole('textbox') as HTMLInputElement
  const submit = screen.getByRole('button', { name: 'agent.question.submit' }) as HTMLButtonElement
  fireEvent.click(option)
  expect(option.getAttribute('aria-checked')).toBe('true')
  fireEvent.change(custom, { target: { value: 'Custom scope' } })
  expect(option.getAttribute('aria-checked')).toBe('false')
  await act(async () => { fireEvent.click(submit) })
  expect(answerQuestion).toHaveBeenCalledWith('chat', 'question', 'Custom scope')
})

it('keeps an IME Enter in a question custom answer from submitting', async () => {
  render(questionView())
  const custom = screen.getByRole('textbox') as HTMLInputElement
  fireEvent.change(custom, { target: { value: '使用当前分支' } })

  fireEvent.keyDown(custom, { key: 'Enter', keyCode: 229 })
  expect(answerQuestion).not.toHaveBeenCalled()

  await act(async () => { fireEvent.keyDown(custom, { key: 'Enter', keyCode: 13 }) })
  expect(answerQuestion).toHaveBeenCalledOnce()
  expect(answerQuestion).toHaveBeenCalledWith('chat', 'question', '使用当前分支')
})

it('consumes the WebKit Enter after compositionend before a real submit', async () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(1000)
  try {
    render(questionView())
    const custom = screen.getByRole('textbox') as HTMLInputElement
    fireEvent.change(custom, { target: { value: '保留现有接口' } })

    fireEvent.compositionStart(custom)
    now.mockReturnValue(1010)
    fireEvent.compositionEnd(custom)
    now.mockReturnValue(1020)
    fireEvent.keyDown(custom, { key: 'Enter', keyCode: 13 })
    expect(answerQuestion).not.toHaveBeenCalled()

    now.mockReturnValue(5000)
    await act(async () => { fireEvent.keyDown(custom, { key: 'Enter', keyCode: 13 }) })
    expect(answerQuestion).toHaveBeenCalledOnce()
    expect(answerQuestion).toHaveBeenCalledWith('chat', 'question', '保留现有接口')
  } finally {
    now.mockRestore()
  }
})

it('does not expose a failed or cancelled question as an interactive card', () => {
  const failed = questionMessage()
  failed.completion = 'failed'
  failed.items![0].complete = false
  const { rerender } = render(questionView(failed, false, null))
  expect(screen.getByText('Which scope?')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  const stopped = { ...failed, completion: 'stopped' as const }
  rerender(questionView(stopped, false, null))
  expect(screen.queryByRole('button', { name: 'agent.question.submit' })).toBeNull()
})

it.each([
  { mode: 'single', failure: 'declined' },
  { mode: 'multi', failure: 'declined' },
  { mode: 'custom', failure: 'declined' },
  { mode: 'single', failure: 'rejected' },
  { mode: 'multi', failure: 'rejected' },
  { mode: 'custom', failure: 'rejected' },
])('unlocks a $mode answer after a $failure launch and preserves it for one retry', async ({ mode, failure }) => {
  let finish!: (accepted: boolean) => void
  let reject!: (error: Error) => void
  answerQuestion.mockReturnValueOnce(new Promise<boolean>((resolve, rejectPromise) => { finish = resolve; reject = rejectPromise }))
  const message = questionMessage(mode === 'multi')
  const { rerender } = render(questionView(message))
  const role = mode === 'multi' ? 'checkbox' : 'radio'
  if (mode !== 'custom') fireEvent.click(screen.getByRole(role, { name: /Option A/ }))
  if (mode === 'multi') fireEvent.click(screen.getByRole(role, { name: /Option B/ }))
  if (mode !== 'single') fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Extra scope' } })
  const answer = mode === 'single' ? 'Option A' : mode === 'multi' ? 'Option A\nOption B\nExtra scope' : 'Extra scope'
  const submit = screen.getByRole('button', { name: 'agent.question.submit' })
  fireEvent.click(submit)
  fireEvent.click(submit)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(answerQuestion).toHaveBeenCalledTimes(1)
  expect(answerQuestion).toHaveBeenLastCalledWith('chat', 'question', answer)
  for (const option of screen.getAllByRole(role)) expect((option as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(true)
  expect((submit as HTMLButtonElement).disabled).toBe(true)

  // The store first saves the answer, then restores the same mounted card on launch failure.
  rerender(questionView(questionMessage(mode === 'multi', answer), true, null))
  expect(screen.getByText('agent.question.answered')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  rerender(questionView(message))
  expect((screen.getByRole('button', { name: 'agent.question.submit' }) as HTMLButtonElement).disabled).toBe(true)
  await act(async () => {
    if (failure === 'rejected') reject(new Error('offline'))
    else finish(false)
  })

  for (const option of screen.getAllByRole(role)) {
    expect((option as HTMLButtonElement).disabled).toBe(false)
    expect(option.getAttribute('aria-checked')).toBe(String(mode !== 'custom' && (mode === 'multi' || option.textContent?.includes('Option A'))))
  }
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(mode === 'single' ? '' : 'Extra scope')
  expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: 'agent.question.submit' }) as HTMLButtonElement).disabled).toBe(false)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'agent.question.submit' })) })
  expect(answerQuestion).toHaveBeenCalledTimes(2)
  expect(answerQuestion).toHaveBeenLastCalledWith('chat', 'question', answer)
})

it('keeps inactive questions locked and answered questions in their saved display', () => {
  const { rerender } = render(questionView(questionMessage(), false, 'another-question'))
  for (const option of screen.getAllByRole('radio')) expect((option as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('textbox') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'agent.question.submit' }) as HTMLButtonElement).disabled).toBe(true)
  rerender(questionView(questionMessage(false, 'Option A'), false, null))
  expect(screen.getByText('agent.question.answered')).toBeTruthy()
  expect(screen.getByText('Option A')).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
})

it('keeps tool previews and public reasoning in source order', () => {
  const message: AgentMessage = { id: 'stream', role: 'assistant', at: 1, completion: 'completed', durationMs: 1234,
    items: [
      { id: 'a', type: 'text', text: 'Before' },
      { id: 'r', type: 'thinking', text: 'Inspecting files' },
      { id: 't', type: 'tool', text: '', title: 'Bash', detail: '{"command":"pwd"}', output: 'one\ntwo\nthree\nfour', status: 'ok' },
      { id: 'b', type: 'text', text: 'After' },
    ] }
  const { rerender } = render(view(message))
  expect(screen.getByText('pwd')).toBeTruthy()
  expect(screen.getByText('Inspecting files')).toBeTruthy()
  expect(screen.queryByText(/four/)).toBeNull()
  expect(screen.getByText('Before').compareDocumentPosition(screen.getByText('pwd')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.output.expand' }))
  expect(screen.getByRole('button', { name: 'agent.output.collapse' })).toBeTruthy()
  expect(screen.getByText(/four/)).toBeTruthy()
  rerender(view({ ...message, items: message.items!.map(item => item.id === 't' ? { ...item, output: item.output + '\nfive' } : item) }))
  expect(screen.getByText(/five/)).toBeTruthy()
  expect(screen.getByRole('status').textContent).toContain('agent.completion.completed')
  expect(screen.getByText('After').compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(serializeAssistantMessage(message)).toContain('four')
})

it('extracts command paths and never splits surrogate pairs in previews', () => {
  expect(toolCommand({ id: 't', type: 'tool', text: '', title: 'Read', detail: '{"file_path":"src/main.rs"}' })).toBe('src/main.rs')
  expect(toolPreview('日志'.repeat(500_000) + '\nend', 2)).toEqual({ text: '日志'.repeat(180) + '\n…', clipped: true })
  const preview = toolPreview('🙂'.repeat(400), 2)
  expect(preview.clipped).toBe(true)
  expect(preview.text).toBe('🙂'.repeat(360) + '\n…')
})

it('keeps a tool row collapsed when a separate output row follows it', () => {
  const message: AgentMessage = { id: 'split', role: 'assistant', at: 1,
    items: [
      { id: 't', type: 'tool', text: '', title: 'Bash', detail: '{"command":"pwd"}', output: 'full output', status: 'ok' },
      { id: 't-output-1', type: 'tool-output', toolId: 't', text: 'streamed' },
    ] }
  const { container } = render(view(message))
  // A completed turn folds its tool rows; open the block to inspect them.
  fireEvent.click(container.querySelector('[aria-expanded]')!)
  // The tool row must not repeat the output that the dedicated row already shows.
  expect(screen.queryByText('full output')).toBeNull()
  expect(screen.getByText('streamed')).toBeTruthy()
})

it('folds consecutive reasoning and tool rows into one expandable block', () => {
  const items: AgentMessage['items'] = []
  for (let n = 0; n < 30; n++) {
    items.push({ id: `think-${n}`, type: 'thinking', text: `reasoning ${n}` })
    items.push({ id: `tool-${n}`, type: 'tool', text: '', title: 'Bash', detail: `{"command":"grep ${n}"}`, status: 'ok' })
    items.push({ id: `tool-${n}-output-1`, type: 'tool-output', toolId: `tool-${n}`, text: `out ${n}` })
  }
  const message: AgentMessage = { id: 'fold', role: 'assistant', at: 1, completion: 'completed', items }
  const { container } = render(view(message))
  // 90 activity rows collapse to a single summary line.
  const blocks = container.querySelectorAll('[aria-expanded]')
  expect(blocks).toHaveLength(1)
  // The summary carries the real counts: 30 tool calls and 30 reasoning blocks.
  expect(blocks[0].textContent).toContain('agent.activitySummary.tools(30)')
  expect(blocks[0].textContent).toContain('agent.activitySummary.reasoning(30)')
  // Folded content is not mounted at all, so the transcript stays small.
  expect(screen.queryByText('grep 0')).toBeNull()
})

it('keeps the running tool row expanded so progress stays visible', () => {
  const message: AgentMessage = { id: 'live', role: 'assistant', at: 1,
    items: [
      { id: 'text', type: 'text', text: 'Working on it' },
      { id: 'tool-1', type: 'tool', text: '', title: 'Bash', detail: '{"command":"pnpm build"}', status: 'running' },
    ] }
  render(view(message, true))
  // While running, the active block is open and its command is on screen.
  expect(screen.getByText('pnpm build')).toBeTruthy()
})

it('keeps only the newest live activity row visible until the block is expanded', () => {
  const items: AgentMessage['items'] = Array.from({ length: 6 }, (_, n) => ({
    id: `tool-${n}`, type: 'tool' as const, text: '', title: 'Bash',
    detail: `{"command":"step-${n}"}`, status: n === 5 ? 'running' as const : 'ok' as const,
  }))
  const message: AgentMessage = { id: 'live-long', role: 'assistant', at: 1, items }
  const { container } = render(view(message, true))
  const header = container.querySelector('[aria-expanded]')!
  expect(header.textContent).toContain('agent.activitySummary.tools(6)')
  // Older rows stay folded while the newest command keeps progress visible.
  expect(screen.queryByText('step-0')).toBeNull()
  expect(screen.getByText('step-5')).toBeTruthy()
  fireEvent.click(header)
  expect(screen.getByText('step-0')).toBeTruthy()
  expect(screen.getByText('step-5')).toBeTruthy()
})

it('folds the live activity row away when the turn completes', () => {
  const items: AgentMessage['items'] = Array.from({ length: 6 }, (_, n) => ({
    id: `tool-${n}`, type: 'tool' as const, text: '', title: 'Bash',
    detail: `{"command":"step-${n}"}`, status: 'ok' as const,
  }))
  const message: AgentMessage = { id: 'live-done', role: 'assistant', at: 1, completion: 'completed', items }
  const { rerender } = render(view(message, true))
  expect(screen.getByText('step-5')).toBeTruthy()
  rerender(view(message, false))
  expect(screen.queryByText('step-5')).toBeNull()
  expect(screen.getByText('agent.activitySummary.tools(6)')).toBeTruthy()
})

it('keeps text, questions and errors outside the folded activity block', () => {
  const activity = Array.from({ length: 6 }, (_, n) =>
    ({ id: `t-${n}`, type: 'tool' as const, text: '', title: 'Bash', status: 'ok' as const }))
  const rows = groupActivity([
    ...activity,
    { id: 'text', type: 'text', text: 'Answer' },
    { id: 'err', type: 'error', text: 'boom' },
    { id: 'q', type: 'question', text: '', header: 'Pick', question: 'Which?', options: [] },
  ])
  expect(rows.map(row => row.kind)).toEqual(['activity', 'item', 'item', 'item'])
  expect(rows.slice(1).map(row => row.kind === 'item' && row.row.item.id)).toEqual(['text', 'err', 'q'])
})

it('leaves short activity runs inline instead of adding a fold click', () => {
  const rows = groupActivity([
    { id: 'think', type: 'thinking', text: 'hmm' },
    { id: 't', type: 'tool', text: '', title: 'Bash', status: 'ok' },
    { id: 'text', type: 'text', text: 'Done' },
  ])
  // Two activity rows do not earn a fold; they keep their own positions.
  expect(rows.map(row => row.kind)).toEqual(['item', 'item', 'item'])
  expect(rows.map(row => row.kind === 'item' && row.row.item.id)).toEqual(['think', 't', 'text'])
})

it('keeps a pending permission distinct and renders its denied state', () => {
  const permissionMessage = (permissionState: 'pending' | 'denied'): AgentMessage => ({
    id: 'permission-reply', role: 'assistant', at: 1, readOnly: true,
    items: [{
      id: 'permission', type: 'permission', title: 'command', detail: 'rm -rf build',
      text: 'Delete build output', requestId: 'req-1', permissionState,
    }],
  })
  const { rerender } = render(view(permissionMessage('pending'), true))
  expect(screen.getByRole('button', { name: 'agent.permission.deny' })).toBeTruthy()

  rerender(view(permissionMessage('denied'), true))
  expect(screen.getByText('agent.permission.denied')).toBeTruthy()
})

it('reuses folded tools only while the reply tail alone changes', () => {
  const items = [...Array.from({ length: 5 }, (_, i) => ({ id: String(i), type: 'tool' as const, text: 'run' })),
    { id: 'reply', type: 'text' as const, text: 'start' }]
  const groups = groupActivity(items)
  const next = [...items.slice(0, -1), { ...items[5], text: 'more' }]
  expect(groupActivity(next, { items, groups })[0]).toBe(groups[0])
  next[0] = { ...next[0], text: 'changed' }
  expect(groupActivity(next, { items, groups })).toEqual(groupActivity(next))
})
