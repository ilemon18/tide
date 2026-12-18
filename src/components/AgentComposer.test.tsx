// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DirEntryInfo, DirPage } from '../lib/ipc'
const { readDir, toast } = vi.hoisted(() => ({ readDir: vi.fn(), toast: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api: { readDir }, errorText: (error: Error) => error.message, errorCode: (error: { code?: string }) => error.code ?? null }))
vi.mock('../store/workspace', () => ({ useWorkspace: (select: (state: unknown) => unknown) => select({ roots: [] }) }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast }) } }))
vi.mock('../store/agent', () => ({ useAgent: Object.assign((select: (state: unknown) => unknown) => select({ skillsByRoot: { '/repo': [{ name: 'audit', path: 'skills/audit', source: 'project', description: 'Inspect' }] }, skillsLoading: {} }), { getState: () => ({ loadSkills: vi.fn() }) }) }))
vi.mock('../store/fileIndex', () => ({ useFileIndex: Object.assign((select: (state: unknown) => unknown) => select({ byRoot: { '/repo': { files: ['src/a.ts'] } }, indexing: {} }), { getState: () => ({ ensure: vi.fn() }) }) }))
const { settings } = vi.hoisted(() => ({ settings: { agentComposerHeight: 90 } }))
vi.mock('../store/settings', () => ({
  AGENT_COMPOSER_MAX_HEIGHT: 480, AGENT_COMPOSER_MIN_HEIGHT: 90,
  useSettings: (select: (state: unknown) => unknown) => select(settings),
}))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, useLocale: () => 'en', t: (key: string) => key }))
vi.mock('./AgentPickers', () => ({ AgentPicker: () => null, CustomProviderPicker: () => null, ModelPicker: () => null, EffortPicker: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { AgentComposer } from './AgentComposer'
import { setAgentDropHover } from '../lib/agentDrop'
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { en } from '../i18n/messages/en'
import { zhCN } from '../i18n/messages/zh-CN'
const dirEntry = (path: string, isDir = true): DirEntryInfo => ({
  path, name: path.split('/').at(-1)!, isDir, isSymlink: false, ignored: false, size: 0, mtime: 0,
})
beforeEach(() => {
  readDir.mockReset().mockImplementation(async (_root: string, rel: string) => ({
    entries: rel === '' ? [dirEntry('src'), dirEntry('empty')] : [dirEntry('src/a.ts', false), dirEntry('src/empty')],
    hasMore: false,
  }))
  toast.mockClear()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 500, 400, 100))
  // jsdom has no text measurement; CodeMirror's measure pass reads geometry through Range.
  const emptyRect = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => Object.assign([emptyRect], { item: () => emptyRect }),
  })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => emptyRect })
})
afterEach(() => { cleanup(); setAgentDropHover(null); settings.agentComposerHeight = 90; vi.restoreAllMocks(); vi.unstubAllGlobals() })
it('orders context, stop and send and allows a standalone plan toggle', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const onChange = vi.fn()
  const view = render(<AgentComposer root="/repo" dropChatId="chat" draft="/plan" mentions={[]} skills={[]} provider="codex" model="" effort=""
    running contextUsage={<button aria-label="context" />} onDraft={onChange} onMentions={onChange} onCommand={onChange}
    onSkills={onChange} onProvider={onChange} onModel={onChange} onEffort={onChange} onStop={onChange} onSend={onChange} />)
  const buttons = [...view.container.querySelectorAll('button')]
  const stop = screen.getByLabelText<HTMLButtonElement>('agent.stopHint')
  const send = screen.getByLabelText<HTMLButtonElement>('agent.queue.send')
  expect(buttons.indexOf(screen.getByLabelText('context'))).toBeLessThan(buttons.indexOf(stop))
  expect(buttons.indexOf(stop)).toBeLessThan(buttons.indexOf(send))
  expect(stop.getAttribute('data-tip')).toBe('agent.stopHint')
  expect(en['agent.stopHint']).toContain('Esc')
  for (const button of [stop, send]) {
    expect(button.className).toContain('h-8')
    expect(button.className).toContain('w-8')
    expect(button.className).toContain('rounded-full')
  }
  expect(stop.className).toContain('bg-agent-block')
  expect(stop.className).not.toContain('bg-accent')
  expect(send.className).toContain('bg-accent')
  expect(send.disabled).toBe(false)
  vi.unstubAllGlobals()
})

function composer(overrides: Partial<React.ComponentProps<typeof AgentComposer>> = {}) {
  const onSend = vi.fn(), onCommand = vi.fn(), onMentions = vi.fn(), onDraft = vi.fn()
  const view = render(<AgentComposer root="/repo" dropChatId="chat" draft="hello" mentions={[]} skills={[]} provider="codex" model="" effort=""
    running={false} onDraft={onDraft} onMentions={onMentions} onCommand={onCommand}
    onSkills={vi.fn()} onProvider={vi.fn()} onModel={vi.fn()} onEffort={vi.fn()} onStop={vi.fn()}
    onSend={onSend} {...overrides} />)
  return { ...view, input: screen.getByRole('textbox'), onSend, onCommand, onMentions, onDraft }
}

function editor(input: HTMLElement) {
  const content = input.classList.contains('cm-content') ? input : input.querySelector<HTMLElement>('.cm-content') ?? input
  return EditorView.findFromDOM(content)!
}

function setDoc(input: HTMLElement, value: string, caret = value.length) {
  const view = editor(input)
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor: caret },
    })
    view.focus()
    // jsdom loses the contenteditable selection after replacing one single-line document with
    // another; mirror the caret into the DOM so CodeMirror's observer does not reset it to 0.
    const line = view.contentDOM.querySelector('.cm-line')
    const node = line?.firstChild
    if (node?.nodeType === Node.TEXT_NODE && !value.includes('\n')) {
      const range = document.createRange()
      range.setStart(node, Math.min(caret, node.textContent?.length ?? 0))
      range.collapse(true)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
  })
}

it('sends Enter and modifier Enter, keeps Shift+Enter, and ignores repeated Enter', () => {
  const { input, onSend } = composer()
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  fireEvent.keyDown(input, { key: 'Enter', repeat: true })
  expect(onSend).toHaveBeenCalledTimes(3)
})

it('carries no drop marker of its own, since the chat panel owns it', () => {
  const { container } = composer()
  // Two nested markers would let the hit test disagree with itself, so the composer only renders the
  // highlight; AgentChat owns `data-agent-drop` for the whole panel.
  expect(container.querySelector('[data-agent-drop]')).toBeNull()
})

it('highlights the composer only while its own chat is hovered', () => {
  const { container } = composer()
  act(() => setAgentDropHover('chat'))
  expect(container.querySelector('[data-drop-active]')?.getAttribute('data-drop-active')).toBe('true')
  // A drag over another chat's panel must leave this one alone
  act(() => setAgentDropHover('other'))
  expect(container.querySelector('[data-drop-active]')).toBeNull()
  act(() => setAgentDropHover(null))
})

it('offers the read-page button only when a page is available, before send', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const onReadPage = vi.fn()
  const view = render(<AgentComposer root="/repo" dropChatId="chat" draft="hello" mentions={[]} skills={[]} provider="codex" model="" effort=""
    running={false} onDraft={vi.fn()} onMentions={vi.fn()} onCommand={vi.fn()} onSkills={vi.fn()}
    onProvider={vi.fn()} onModel={vi.fn()} onEffort={vi.fn()} onStop={vi.fn()} onSend={vi.fn()}
    onReadPage={onReadPage} readPageEnabled />)
  const button = screen.getByLabelText<HTMLButtonElement>('browser.read')
  expect(button.getAttribute('data-tip')).toBe('browser.readHint')
  const buttons = [...view.container.querySelectorAll<HTMLButtonElement>('button')]
  expect(buttons.indexOf(button)).toBeLessThan(buttons.indexOf(screen.getByLabelText<HTMLButtonElement>('agent.send')))
  fireEvent.click(button)
  expect(onReadPage).toHaveBeenCalledOnce()
  vi.unstubAllGlobals()
})

it('disables the read-page button while no page is loaded and hides it without a handler', () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const first = composer({ onReadPage: vi.fn(), readPageEnabled: false })
  expect((screen.getByLabelText('browser.read') as HTMLButtonElement).disabled).toBe(true)
  first.unmount()
  composer()
  expect(screen.queryByLabelText('browser.read')).toBeNull()
  vi.unstubAllGlobals()
})

it.each(['中文', '日本語'])('prioritizes %s composition over sends and tag removal including WebKit end ordering', text => {
  const { input, onSend, onMentions } = composer({ draft: 'hello', mentions: [{ rel: 'a.ts', isDir: false }] })
  fireEvent.compositionStart(input)
  setDoc(input, text)
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
  fireEvent.keyDown(input, { key: 'Backspace' })
  expect(onMentions).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input)
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 })
  expect(onSend).not.toHaveBeenCalled()
})

it('re-evaluates the slash picker when composition ends after the committed change', () => {
  const { input } = composer({ draft: '' })
  fireEvent.compositionStart(input)
  setDoc(input, '/', 1)
  expect(screen.queryByText('/new')).toBeNull()
  fireEvent.compositionEnd(input)
  expect(screen.getByText('/new')).toBeTruthy()
})

it('keeps the slash picker working when composition ends before its committed change', () => {
  const { input } = composer({ draft: '' })
  fireEvent.compositionStart(input)
  fireEvent.compositionEnd(input)
  setDoc(input, '/', 1)
  expect(screen.getByText('/new')).toBeTruthy()
})

it('selects a command candidate on Enter before sending', () => {
  const { input, onSend, onCommand } = composer({ draft: '/plan' })
  setDoc(input, '/pla', 4)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onCommand).toHaveBeenCalledWith('plan')
  expect(onSend).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
})

it('selects the highlighted /p command with Enter and keeps focus for the next send', () => {
  const { input, onSend, onCommand, onDraft } = composer({ draft: '/p' })
  query(input, '/p')
  expect(screen.getByText('/compact')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onCommand).toHaveBeenCalledWith(undefined)
  expect(onDraft).toHaveBeenCalledWith('/compact ')
  expect(document.activeElement).toBe(input)
  expect(editor(input).state.selection.main.head).toBe('/compact '.length)
  expect(onSend).not.toHaveBeenCalled()

  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(input)
})

it('inserts a line on Shift+Enter without leaving the editor', () => {
  const { input, onSend } = composer()
  setDoc(input, 'hello', 5)
  fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
  expect(onSend).not.toHaveBeenCalled()
  expect(editor(input).state.doc.toString()).toBe('hello\n')
  expect(editor(input).state.selection.main.head).toBe(6)
  expect(document.activeElement).toBe(input)
})

it('keeps focus and resets the caret when the sent draft is cleared', () => {
  const onSend = vi.fn()
  const props = {
    root: '/repo', dropChatId: 'chat', mentions: [], skills: [], provider: 'codex', model: '', effort: '', running: false,
    onDraft: vi.fn(), onMentions: vi.fn(), onCommand: vi.fn(), onSkills: vi.fn(),
    onProvider: vi.fn(), onModel: vi.fn(), onEffort: vi.fn(), onStop: vi.fn(), onSend,
  } satisfies Omit<React.ComponentProps<typeof AgentComposer>, 'draft'>
  const view = render(<AgentComposer {...props} draft="hello" />)
  const input = screen.getByRole('textbox')
  setDoc(input, 'hello', 5)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()

  view.rerender(<AgentComposer {...props} draft="" />)
  expect(screen.getByRole('textbox')).toBe(input)
  expect(document.activeElement).toBe(input)
  expect(editor(input).state.selection.main.head).toBe(0)
})

it('keeps focus outside a newly mounted inactive chat, then focuses the active chat', () => {
  const previous = document.activeElement
  const inactive = composer()
  expect(document.activeElement).toBe(previous)
  inactive.unmount()
  const active = composer({ autoFocusKey: 'chat:0' })
  expect(document.activeElement).toBe(active.input)
})

it('returns focus and the caret to the editor after a mouse send', () => {
  const { input, onSend } = composer()
  const send = screen.getByRole('button', { name: 'agent.send' })
  send.focus()
  expect(document.activeElement).toBe(send)
  fireEvent.click(send)
  expect(onSend).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(input)
  expect(editor(input).state.selection.main.empty).toBe(true)
})

it('returns focus to the editor after stopping the running turn', () => {
  const onStop = vi.fn()
  const { input } = composer({ running: true, onStop })
  const stop = screen.getByRole('button', { name: 'agent.stopHint' })
  stop.focus()
  expect(document.activeElement).toBe(stop)
  fireEvent.click(stop)
  expect(onStop).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(input)
})

it('renders command candidates as a floating layer without changing the composer structure', () => {
  const { input, container } = composer({ draft: '/pl' })
  setDoc(input, '/pla', 4)
  const candidate = screen.getByText('/plan')
  const popup = candidate.closest('[data-agent-suggestions]')
  expect(popup?.classList.contains('absolute')).toBe(true)
  expect(popup?.classList.contains('bottom-full')).toBe(true)
  expect(container.querySelector('[data-agent-composer-editor]')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.send' })).toBeTruthy()
})

it.each([{ draft: '  ' }, { pendingQuestion: true }, { pendingPlan: true }])('keeps empty and pending-card send guards: %j', options => {
  const { input, onSend } = composer(options)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).not.toHaveBeenCalled()
})

it('sends a loaded pending plan continuation with a non-empty draft', () => {
  const { input, onSend } = composer({ draft: 'Cover failures', pendingPlan: true, canContinuePlan: true })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
})

it('keeps an empty pending-plan continuation blocked', () => {
  const { input, onSend } = composer({ draft: '  ', pendingPlan: true, canContinuePlan: true })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).not.toHaveBeenCalled()
})

it('uses the same send action to enqueue while running', () => {
  const { input, onSend } = composer({ running: true })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
})

it('turns multi-line and long pastes into inline chips while keeping short one-line paste native', () => {
  const onPasteText = vi.fn((text: string) => text === 'rejected\npaste' ? null : { token: '{{tide-paste:new}}', text: 'hello{{tide-paste:new}}' })
  const { input } = composer({ onPasteText })
  const paste = (text: string, caret = 5) => {
    setDoc(input, 'hello', caret)
    return fireEvent.paste(input, { clipboardData: { files: [], getData: () => text } })
  }
  paste('plain words')
  expect(onPasteText).not.toHaveBeenCalled()
  expect(paste('two\nlines')).toBe(false)
  expect(onPasteText).toHaveBeenLastCalledWith('two\nlines', 5, 5)
  expect(editor(input).state.doc.toString()).toBe('hello{{tide-paste:new}}')
  expect(paste('x'.repeat(800))).toBe(false)
  expect(onPasteText).toHaveBeenLastCalledWith('x'.repeat(800), 5, 5)
  paste('rejected\npaste')
  expect(onPasteText).toHaveBeenLastCalledWith('rejected\npaste', 5, 5)
})

it('enables send and Enter when the draft contains only an inline pasted snapshot', () => {
  const attachment = { id: 'paste-1', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'one\ntwo', label: 'Pasted text' }
  const { input, onSend, container } = composer({
    draft: '{{tide-paste:paste-1}}',
    attachments: [attachment],
  })
  expect((container.querySelector('button[data-tip="agent.composer.sendHint"]') as HTMLButtonElement).disabled).toBe(false)
  expect(screen.getByText('agent.context.pastedText')).toBeTruthy()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
})

it('keeps legacy attachment-only drafts sendable without typed text', () => {
  const attachment = { id: 'paste-old', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'legacy body', label: 'Pasted text' }
  const { input, onSend, container } = composer({ draft: '', attachments: [attachment] })
  expect((container.querySelector('button[data-tip="agent.composer.sendHint"]') as HTMLButtonElement).disabled).toBe(false)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).toHaveBeenCalledOnce()
})

it('removes an inline pasted snapshot from its block button', () => {
  const onRemovePastedText = vi.fn()
  const attachment = { id: 'paste-1', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'one\ntwo', label: 'Pasted text' }
  composer({ draft: '{{tide-paste:paste-1}}', attachments: [attachment], onRemovePastedText })
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(onRemovePastedText).toHaveBeenCalledWith('paste-1')
})

it('converts an inline pasted snapshot into editable text from the button before remove', () => {
  const attachment = { id: 'paste-1', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'one\ntwo', label: 'Pasted text' }
  const { input, container, onDraft } = composer({
    draft: 'before {{tide-paste:paste-1}} after',
    attachments: [attachment],
  })
  const chip = container.querySelector('[data-paste-id="paste-1"]')!
  const buttons = [...chip.querySelectorAll('button')]
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
    'agent.context.editPastedText',
    'agent.context.remove',
  ])
  fireEvent.click(buttons[0])

  const view = editor(input)
  expect(view.state.doc.toString()).toBe('before one\ntwo after')
  expect(view.state.selection.main.head).toBe('before one\ntwo'.length)
  expect(onDraft).toHaveBeenLastCalledWith('before one\ntwo after')
  // Restoring the placeholder would leave no attachment behind, so conversion is not undoable.
  expect(undo(view)).toBe(false)
  expect(view.state.doc.toString()).toBe('before one\ntwo after')
})

it('cannot convert a pasted snapshot while the composer is disabled', () => {
  const attachment = { id: 'paste-1', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 1,
    text: 'one\ntwo', label: 'Pasted text' }
  const { input, container } = composer({
    draft: '{{tide-paste:paste-1}}',
    attachments: [attachment],
    disabled: true,
  })
  const buttons = [...container.querySelector('[data-paste-id="paste-1"]')!.querySelectorAll<HTMLButtonElement>('button')]
  expect(buttons).toHaveLength(2)
  expect(buttons.every(button => button.disabled)).toBe(true)
  fireEvent.click(buttons[0])
  expect(editor(input).state.doc.toString()).toBe('{{tide-paste:paste-1}}')
})

it.each([{}, { running: true }, { pendingQuestion: true }, { pendingPlan: true }])(
  'keeps only the short Enter hint on the send button: %j', options => {
    const { container } = composer(options)
    const button = container.querySelector('button[data-tip="agent.composer.sendHint"]')!
    expect(button).toBeTruthy()
    expect(button.getAttribute('data-tip')).toBe('agent.composer.sendHint')
    expect(en['agent.composer.sendHint']).toBe('Press Enter to send')
    expect(zhCN['agent.composer.sendHint']).toBe(String.fromCodePoint(0x70b9, 0x51fb) + 'Enter' + String.fromCodePoint(0x53d1, 0x9001))
    if ('pendingQuestion' in options) expect(screen.getByRole('textbox').getAttribute('aria-placeholder')).toBe('agent.question.pendingHint')
    if ('pendingPlan' in options) expect(screen.getByRole('textbox').getAttribute('aria-placeholder')).toBe('agent.plan.pendingHint')
  },
)

it('advertises composer continuation when the loaded plan card can continue', () => {
  const { container } = composer({ draft: '', pendingPlan: true, canContinuePlan: true })
  expect(screen.getByRole('textbox').getAttribute('aria-placeholder')).toBe('agent.plan.continuePlaceholder')
  const button = container.querySelector('button[data-tip="agent.composer.sendHint"]')!
  expect(button.getAttribute('aria-label')).toBe('agent.plan.continueAction')
})

it('ignores native composition flags and keyCode 229 even without composition lifecycle events', () => {
  const { input, onSend } = composer()
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true, ctrlKey: true })
  fireEvent.keyDown(input, { key: 'Enter', keyCode: 229, metaKey: true })
  expect(onSend).not.toHaveBeenCalled()
})
it.each(['@src/a', '$au'])('commits %s completion before sending', value => {
  const { input, onSend, onMentions } = composer({ draft: value })
  setDoc(input, value + 'd', value.length)
  // Put the caret after the original query to exercise the nearest-token contract.
  setDoc(input, value, value.length)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onSend).not.toHaveBeenCalled()
  if (value.startsWith('@')) expect(onMentions).toHaveBeenCalledWith([{ rel: 'src/a.ts', isDir: false }])
})

it.each([60, 90, 150])('uses at least 90px for a saved composer height of %s', saved => {
  settings.agentComposerHeight = saved
  const { container } = composer()
  const editorHost = container.querySelector<HTMLElement>('[data-agent-composer-editor]')!
  expect(editorHost.style.minHeight).toBe(`${Math.max(90, saved)}px`)
})

it('clamps short windows without overwriting the saved minimum', () => {
  settings.agentComposerHeight = 300
  vi.stubGlobal('innerHeight', 240)
  const { container } = composer()
  const editorHost = container.querySelector<HTMLElement>('[data-agent-composer-editor]')!
  expect(editorHost.style.minHeight).toBe('120px')
  expect(editorHost.style.maxHeight).toBe('120px')
  expect(settings.agentComposerHeight).toBe(300)
})

it('keeps the saved height as the minimum while the window caps growth', () => {
  settings.agentComposerHeight = 300
  vi.stubGlobal('innerHeight', 400)
  const { container } = composer()
  const editorHost = container.querySelector<HTMLElement>('[data-agent-composer-editor]')!
  expect(editorHost.style.minHeight).toBe('200px')
  expect(editorHost.style.maxHeight).toBe('200px')
})

it('frames the input, chips and toolbar together in the initial layout', () => {
  const { input, container } = composer({ outlined: true, command: 'plan' })
  const frame = container.firstElementChild!
  expect(frame.classList.contains('border-accent')).toBe(true)
  expect(frame.classList.contains('bg-agent-field')).toBe(true)
  expect(frame.contains(input)).toBe(true)
  expect(frame.contains(screen.getByText('/plan'))).toBe(true)
  expect(frame.contains(screen.getByRole('button', { name: 'agent.send' }))).toBe(true)
})

function query(input: HTMLElement, value: string) {
  setDoc(input, value + 'x', value.length)
  setDoc(input, value, value.length)
}

it('opens all commands on a bare slash and supports mouse selection beyond the first eight', () => {
  const { input, onCommand, onDraft, onSend } = composer({ draft: '/' })
  query(input, '/')
  expect(screen.getByText('/new')).toBeTruthy()
  expect(screen.getByText('/help')).toBeTruthy()
  expect(screen.getByText('/new').closest('button')?.getAttribute('data-candidate-index')).toBe('0')
  expect(screen.getByText('/help').closest('button')?.parentElement?.style.maxHeight).toBe('224px')
  fireEvent.mouseDown(screen.getByText('/help'))
  expect(onCommand).toHaveBeenCalledWith(undefined)
  expect(onDraft).toHaveBeenCalledWith('/help ')
  expect(onSend).not.toHaveBeenCalled()
})

it('wraps keyboard navigation through the complete command list and closes with Escape', () => {
  const { input, onDraft, onSend } = composer({ draft: '/' })
  query(input, '/')
  fireEvent.keyDown(input, { key: 'ArrowUp' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(onDraft).toHaveBeenCalledWith('/help ')
  query(input, '/')
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByText('/help')).toBeNull()
  expect(onSend).not.toHaveBeenCalled()
})

it('positions the caret after the selected local command for arguments', () => {
  const onDraft = vi.fn()
  const view = composer({ draft: '/mod', onDraft })
  query(view.input, '/mod')
  fireEvent.mouseDown(screen.getByText('/model'))
  expect(onDraft).toHaveBeenCalledWith('/model ')
  expect(editor(view.input).state.selection.main.head).toBe('/model '.length)
})

it.each(['empty', 'src'])('references the %s directory with its directory flag', async path => {
  const { input, onMentions, onDraft, onSend } = composer({ draft: '@' + path })
  query(input, '@' + path)
  await screen.findByText(path + '/')
  fireEvent.keyDown(input, { key: 'Enter' })
  await waitFor(() => expect(onMentions).toHaveBeenCalledWith([{ rel: path, isDir: true }]))
  expect(onDraft).toHaveBeenCalledWith('')
  expect(onSend).not.toHaveBeenCalled()
})

it('finds empty nested folders through typed directory paths', async () => {
  const { input, onMentions } = composer({ draft: '@src/empty' })
  query(input, '@src/empty')
  fireEvent.mouseDown(await screen.findByText('src/empty/'))
  await waitFor(() => expect(onMentions).toHaveBeenCalledWith([{ rel: 'src/empty', isDir: true }]))
  expect(readDir).toHaveBeenCalledWith('/repo', 'src', 0, 200)
})

it('does not duplicate a selected directory chip', async () => {
  const { input, onMentions, onDraft } = composer({ draft: '@src', mentions: [{ rel: 'src', isDir: true }] })
  query(input, '@src')
  fireEvent.mouseDown(screen.getByText('src/'))
  await waitFor(() => expect(onDraft).toHaveBeenCalledWith(''))
  expect(onMentions).not.toHaveBeenCalled()
})

it('keeps the token and reports an inferred directory that disappeared before selection', async () => {
  readDir.mockResolvedValue({ entries: [], hasMore: false })
  const { input, onMentions, onDraft } = composer({ draft: '@src' })
  query(input, '@src')
  onDraft.mockClear()
  fireEvent.mouseDown(screen.getByText('src/'))
  await waitFor(() => expect(toast).toHaveBeenCalled())
  expect(onMentions).not.toHaveBeenCalled()
  expect(onDraft).not.toHaveBeenCalled()
})

it('does not apply a pending selection after Escape', async () => {
  let resolve!: (page: Partial<DirPage>) => void
  readDir.mockReturnValue(new Promise(done => { resolve = done }))
  const { input, onMentions, onDraft } = composer({ draft: '@src' })
  query(input, '@src')
  onDraft.mockClear()
  fireEvent.mouseDown(screen.getByText('src/'))
  fireEvent.keyDown(input, { key: 'Escape' })
  await act(async () => { resolve({ entries: [dirEntry('src')], hasMore: false }) })
  expect(onMentions).not.toHaveBeenCalled()
  expect(onDraft).not.toHaveBeenCalled()
})

it('discards a directory response after switching query directories', async () => {
  let resolve!: (page: Partial<DirPage>) => void
  readDir.mockReturnValueOnce(new Promise(done => { resolve = done }))
  const { input } = composer({ draft: '@' })
  query(input, '@')
  query(input, '@src/')
  await screen.findByText('src/empty/')
  await act(async () => { resolve({ entries: [dirEntry('obsolete')], hasMore: false }) })
  expect(screen.queryByText('obsolete/')).toBeNull()
})

it.each(['@src', '/', '$au'])('clamps %s suggestions below the chat title and remeasures on resize', value => {
  const boundary = document.createElement('div')
  Object.defineProperty(boundary, 'getBoundingClientRect', {
    configurable: true,
    value: vi.fn(() => new DOMRect(0, 400, 400, 300)),
  })
  const { input, container } = composer({ draft: value, popupBoundaryRef: { current: boundary } })
  query(input, value)
  const popup = container.querySelector<HTMLElement>('[data-agent-suggestions]')!
  expect(popup.style.maxHeight).toBe('92px')
  vi.mocked(boundary.getBoundingClientRect).mockReturnValue(new DOMRect(0, 100, 400, 600))
  fireEvent(window, new Event('resize'))
  expect(popup.style.maxHeight).toBe('260px')
  expect(container.querySelector('[data-agent-composer-editor]')).toBeTruthy()
})
