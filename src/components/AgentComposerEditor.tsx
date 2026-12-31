import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Compartment, EditorState, Prec, RangeSetBuilder, StateField, Transaction, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  WidgetType,
  drawSelection,
  dropCursor,
  keymap,
  placeholder,
  type DecorationSet,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands'
import { UI_ICONS, type IconName } from '../assets/uiIcons.generated'
import { composerRange, rememberComposerRange } from '../lib/agentRecoverySync'
import type { VoiceInsertResult } from '../lib/agentVoice'
import type { AgentContextAttachment } from '../lib/ipc'
import { expandPasteTokens, pastedTextLineCount, pasteToken } from '../lib/agentPaste'
import { useLocale, useT } from '../i18n'

export type VoiceRange = { from: number; to: number; doc: EditorState['doc'] }
export type AgentComposerEditorHandle = {
  voiceRange: () => VoiceRange | undefined
  insertVoice: (range: VoiceRange, text: string, fits: (next: string) => boolean) => VoiceInsertResult
  focus: () => void
  setValue: (text: string, caret?: number) => void
  /** Re-run selection callbacks with the current text/caret after an IME composition ends. */
  refreshSelection: () => void
}

type PasteResult = { token: string; text: string }

type Props = {
  chatId?: string
  value: string
  attachments?: AgentContextAttachment[]
  disabled?: boolean
  placeholder: string
  minHeight: number
  maxHeight: number
  autoFocusKey?: number | string
  onChange: (text: string, head: number, composing?: boolean) => void
  onSelection: (text: string, head: number, composing?: boolean) => void
  onPasteText?: (text: string, from: number, to: number) => PasteResult | null
  /** A pasted image: stored outside the draft, so it never enters the editor text. */
  onAttachFile?: (file: File) => Promise<boolean>
  onRemovePastedText: (id: string) => void
  onKeyDown: (event: KeyboardEvent, text: string, from: number, to: number) => boolean
  onCompositionStart: () => void
  onCompositionEnd: () => void
  onBlur: () => void
}

const EMPTY_ATTACHMENTS: AgentContextAttachment[] = []
const isTerminalFocused = () => Boolean(document.activeElement?.closest('.xterm, .xterm-helper-textarea'))

const editorTheme = EditorView.theme({
  '&': {
    flex: '1',
    minHeight: '0',
    backgroundColor: 'transparent',
    color: 'var(--c-fg)',
    fontSize: '14px',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    minHeight: '0',
    overflowY: 'auto',
    overflowX: 'hidden',
    fontFamily: 'inherit',
    lineHeight: '1.625',
  },
  '.cm-content': {
    padding: '4px 0',
    caretColor: 'var(--c-fg)',
    minHeight: '100%',
  },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--c-muted)', opacity: '0.6' },
  '.cm-selectionBackground, ::selection': { backgroundColor: 'var(--c-selection)' },
  // The stock 1.2px dark stroke nearly vanishes at 1x and half-clips at the line start. Match the
  // file editor's accent caret so it stays readable while blinking.
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--c-accent)', borderLeftWidth: '2px' },
})

function uiIcon(name: IconName, size = 12): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.6')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.innerHTML = UI_ICONS[name]
  return svg
}

class PasteWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly label: string,
    readonly editLabel: string,
    readonly removeLabel: string,
    readonly disabled: boolean,
    readonly edit: (view: EditorView, from: number, id: string) => void,
    readonly remove: (id: string) => void,
  ) {
    super()
  }

  eq(other: WidgetType): boolean {
    return other instanceof PasteWidget && this.id === other.id && this.label === other.label &&
      this.editLabel === other.editLabel && this.removeLabel === other.removeLabel && this.disabled === other.disabled
  }

  toDOM(view: EditorView): HTMLElement {
    const chip = document.createElement('span')
    chip.className = 'mx-0.5 inline-flex max-w-full items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-1.5 py-0.5 align-middle text-xs text-fg/80'
    chip.dataset.pasteId = this.id
    const icon = uiIcon('clipboard')
    icon.classList.add('shrink-0', 'text-muted')
    const label = document.createElement('span')
    label.className = 'truncate whitespace-nowrap'
    label.textContent = this.label
    const keepEditorFocus = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const editButton = document.createElement('button')
    editButton.type = 'button'
    editButton.disabled = this.disabled
    editButton.className = 'flex h-4 w-4 shrink-0 items-center justify-center rounded-inline text-muted/70 hover:bg-hover hover:text-fg disabled:cursor-not-allowed'
    editButton.setAttribute('aria-label', this.editLabel)
    editButton.title = this.editLabel
    editButton.append(uiIcon('edit'))
    editButton.addEventListener('mousedown', keepEditorFocus)
    editButton.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (this.disabled) return
      let from: number
      try { from = view.posAtDOM(chip) } catch { return }
      this.edit(view, from, this.id)
    })
    const removeButton = document.createElement('button')
    removeButton.type = 'button'
    removeButton.disabled = this.disabled
    removeButton.className = 'flex h-4 w-4 shrink-0 items-center justify-center rounded-inline text-muted/70 hover:bg-hover hover:text-fg disabled:cursor-not-allowed'
    removeButton.setAttribute('aria-label', this.removeLabel)
    removeButton.textContent = '×'
    removeButton.addEventListener('mousedown', keepEditorFocus)
    removeButton.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (!this.disabled) this.remove(this.id)
    })
    chip.append(icon, label, editButton, removeButton)
    return chip
  }

  ignoreEvent(): boolean {
    return true
  }
}

function pasteDecorations(
  text: string,
  attachments: readonly AgentContextAttachment[],
  labels: {
    edit: string
    remove: string
    disabled: boolean
    editAt: (view: EditorView, from: number, id: string) => void
    removeById: (id: string) => void
    lineLabel: (count: number) => string
  },
): DecorationSet {
  const byId = new Map(attachments.filter(item => item.kind === 'pasted-text').map(item => [item.id, item]))
  const builder = new RangeSetBuilder<Decoration>()
  const source = /\{\{tide-paste:([A-Za-z0-9_-]+)\}\}/g
  for (const match of text.matchAll(source)) {
    if (match.index === undefined) continue
    const item = byId.get(match[1])
    if (!item) continue
    builder.add(match.index, match.index + match[0].length, Decoration.replace({
      widget: new PasteWidget(
        item.id,
        labels.lineLabel(pastedTextLineCount(item.text)),
        labels.edit,
        labels.remove,
        labels.disabled,
        labels.editAt,
        labels.removeById,
      ),
    }))
  }
  return builder.finish()
}

export const AgentComposerEditor = forwardRef<AgentComposerEditorHandle, Props>(function AgentComposerEditor({
  chatId,
  value,
  attachments = EMPTY_ATTACHMENTS,
  disabled = false,
  placeholder: placeholderText,
  minHeight,
  maxHeight,
  autoFocusKey,
  onChange,
  onSelection,
  onPasteText,
  onAttachFile,
  onRemovePastedText,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  onBlur,
}: Props, ref) {
  const t = useT()
  const locale = useLocale()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const applyingExternal = useRef(false)
  const onChangeRef = useRef(onChange)
  const onSelectionRef = useRef(onSelection)
  const onPasteTextRef = useRef(onPasteText)
  const onAttachFileRef = useRef(onAttachFile)
  const onRemovePastedTextRef = useRef(onRemovePastedText)
  const onKeyDownRef = useRef(onKeyDown)
  const attachmentsRef = useRef(attachments)
  const labelsRef = useRef({
    edit: t('agent.context.editPastedText'),
    remove: t('agent.context.remove'),
    lineLabel: (count: number) => t('agent.context.pastedText', { count }),
  })
  const formatCompartment = useRef(new Compartment())
  const placeholderCompartment = useRef(new Compartment())
  const editableCompartment = useRef(new Compartment())

  onChangeRef.current = onChange
  onSelectionRef.current = onSelection
  onPasteTextRef.current = onPasteText
  onAttachFileRef.current = onAttachFile
  onRemovePastedTextRef.current = onRemovePastedText
  onKeyDownRef.current = onKeyDown
  attachmentsRef.current = attachments
  labelsRef.current = {
    edit: t('agent.context.editPastedText'),
    remove: t('agent.context.remove'),
    lineLabel: (count: number) => t('agent.context.pastedText', { count }),
  }

  const editPastedText = (view: EditorView, from: number, id: string) => {
    const item = attachmentsRef.current.find(entry => entry.kind === 'pasted-text' && entry.id === id)
    if (!item || item.kind !== 'pasted-text') return
    const token = pasteToken(id)
    const to = from + token.length
    if (view.state.sliceDoc(from, to) !== token) return
    const head = from + item.text.length
    view.dispatch({
      changes: { from, to, insert: item.text },
      selection: { anchor: head },
      effects: EditorView.scrollIntoView(head),
      // The attachment is pruned when its placeholder disappears. Reverting this one conversion
      // would restore a placeholder without its body, while normal edits remain undoable.
      annotations: [Transaction.addToHistory.of(false), isolateHistory.of('full')],
    })
    view.focus()
  }

  const pasteFormat = (locked: boolean): Extension[] => {
    const field = StateField.define<DecorationSet>({
      create: state => pasteDecorations(state.doc.toString(), attachmentsRef.current, {
        edit: labelsRef.current.edit,
        remove: labelsRef.current.remove,
        disabled: locked,
        editAt: editPastedText,
        removeById: id => onRemovePastedTextRef.current(id),
        lineLabel: labelsRef.current.lineLabel,
      }),
      update: (decorations, tr) => tr.docChanged
        ? pasteDecorations(tr.state.doc.toString(), attachmentsRef.current, {
            edit: labelsRef.current.edit,
            remove: labelsRef.current.remove,
            disabled: locked,
            editAt: editPastedText,
            removeById: id => onRemovePastedTextRef.current(id),
            lineLabel: labelsRef.current.lineLabel,
          })
        : decorations,
      provide: value => EditorView.decorations.from(value),
    })
    return [field, EditorView.atomicRanges.of(view => view.state.field(field, false) ?? Decoration.none)]
  }

  useImperativeHandle(ref, () => ({
    focus: () => viewRef.current?.focus(),
    voiceRange: () => {
      const state = viewRef.current?.state
      if (state) return { from: state.selection.main.from, to: state.selection.main.to, doc: state.doc }
    },
    insertVoice: ({from,to,doc}, text, fits): VoiceInsertResult => {
      const view = viewRef.current
      if (!view || view.state.readOnly || view.state.doc !== doc) return false
      if (view.compositionStarted) return 'voice.composing'
      if (text.includes('{{tide-paste:')) return 'voice.reservedText'
      const current = doc.toString()
      for (const token of current.matchAll(/\{\{tide-paste:[A-Za-z0-9_-]+\}\}/g)) {
        if (from < token.index + token[0].length && to > token.index) return 'voice.pasteSelection'
      }
      const insert = text.replace(/\r\n?/g, '\n')
      if (!fits(current.slice(0,from) + insert + current.slice(to))) return 'error.agent.requestTooLarge'
      view.dispatch({ changes: {from,to,insert}, selection: {anchor:from + insert.length},
        annotations: isolateHistory.of('full'), scrollIntoView:true })
      view.focus()
      return true
    },
    setValue: (text, caret) => {
      const view = viewRef.current
      if (!view) return
      const current = view.state.doc.toString()
      const head = Math.max(0, Math.min(text.length, caret ?? view.state.selection.main.head))
      if (current !== text) {
        applyingExternal.current = true
        view.dispatch({
          changes: { from: 0, to: current.length, insert: text },
          selection: { anchor: head },
        })
        applyingExternal.current = false
      } else if (view.state.selection.main.head !== head) {
        view.dispatch({ selection: { anchor: head } })
      }
      if (!isTerminalFocused()) view.focus()
    },
    refreshSelection: () => {
      const view = viewRef.current
      if (!view) return
      // Called after compositionend: recompute triggers even when the last change arrived first.
      onSelectionRef.current(view.state.doc.toString(), view.state.selection.main.head, false)
    },
  }), [])

  useEffect(() => {
    const parent = hostRef.current
    if (!parent) return
    const state = EditorState.create({
      doc: value,
      selection: chatId ? composerRange(chatId, value.length) : undefined,
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        EditorView.lineWrapping,
        editorTheme,
        // Composer actions must run before CodeMirror's default bindings, but key events still
        // need CodeMirror's own keydown bookkeeping and composition filtering.
        Prec.highest(EditorView.domEventHandlers({
          keydown(event, view) {
            const text = view.state.doc.toString()
            const { from, to } = view.state.selection.main
            return onKeyDownRef.current(event, text, from, to)
          },
        })),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        placeholderCompartment.current.of([
          placeholder(placeholderText),
          EditorView.contentAttributes.of({
            role: 'textbox',
            'aria-label': placeholderText,
            'aria-placeholder': placeholderText,
            'aria-multiline': 'true',
            autocapitalize: 'off',
            spellcheck: 'false',
          }),
        ]),
        editableCompartment.current.of([EditorView.editable.of(!disabled), EditorState.readOnly.of(disabled)]),
        formatCompartment.current.of(pasteFormat(disabled)),
        EditorView.updateListener.of(update => {
          if (applyingExternal.current) return
          const text = update.state.doc.toString()
          const head = update.state.selection.main.head
          // CodeMirror owns the authoritative IME state: browser composition events can arrive
          // before the committed change or lose their end event, which must not disable pickers.
          const composing = update.view.compositionStarted
          if (update.docChanged) onChangeRef.current(text, head, composing)
          if (update.docChanged || update.selectionSet) {
            if (chatId) rememberComposerRange(chatId, text, update.state.selection.main.anchor, head)
            onSelectionRef.current(text, head, composing)
          }
        }),
        EditorView.domEventHandlers({
          paste(event, view) {
            const clipboard = event.clipboardData
            if (!clipboard) return false
            // An image on the clipboard is a File, not text: hand it to the attachment path. Done
            // before the text branch because the old code returned early on any file, silently
            // dropping screenshots.
            const images = [...clipboard.files].filter(item => item.type.startsWith('image/'))
            if (images.length) {
              const store = onAttachFileRef.current
              if (!store) return false
              event.preventDefault()
              // Keep clipboard order and stop at the first failed write or attachment limit.
              void (async () => {
                for (const image of images) {
                  if (!await store(image)) break
                }
              })()
              return true
            }
            if (clipboard.files.length > 0) return false
            const text = clipboard.getData('text/plain')
            if (!text) return false
            const { from, to } = view.state.selection.main
            const result = onPasteTextRef.current?.(text, from, to)
            event.preventDefault()
            if (result) {
              applyingExternal.current = true
              view.dispatch({
                changes: { from, to, insert: result.token },
                selection: { anchor: from + result.token.length },
              })
              applyingExternal.current = false
              const next = view.state.doc.toString()
              const head = from + result.token.length
              onChangeRef.current(next, head, view.compositionStarted)
              onSelectionRef.current(next, head, view.compositionStarted)
            } else {
              view.dispatch({
                changes: { from, to, insert: text },
                selection: { anchor: from + text.length },
              })
            }
            return true
          },
          copy(event, view) {
            const clipboard = event.clipboardData
            if (!clipboard) return false
            const { from, to } = view.state.selection.main
            clipboard.setData('text/plain', expandPasteTokens(view.state.sliceDoc(from, to), attachmentsRef.current))
            event.preventDefault()
            return true
          },
          cut(event, view) {
            const clipboard = event.clipboardData
            if (!clipboard || view.state.selection.main.empty) return false
            const { from, to } = view.state.selection.main
            clipboard.setData('text/plain', expandPasteTokens(view.state.sliceDoc(from, to), attachmentsRef.current))
            event.preventDefault()
            view.dispatch({ changes: { from, to } })
            return true
          },
        }),
      ],
    })
    const view = new EditorView({ state, parent })
    viewRef.current = view
    // The autoFocusKey effect owns focus, including when a split is restored behind the editor.
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // The view is intentionally created once; props are reconciled through effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    const head = Math.min(view.state.selection.main.head, value.length)
    applyingExternal.current = true
    view.dispatch({
      changes: { from: 0, to: current.length, insert: value },
      selection: { anchor: head },
    })
    applyingExternal.current = false
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: formatCompartment.current.reconfigure(pasteFormat(disabled)),
    })
  }, [attachments, disabled, locale])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: placeholderCompartment.current.reconfigure([
        placeholder(placeholderText),
        EditorView.contentAttributes.of({
          role: 'textbox',
          'aria-label': placeholderText,
          'aria-placeholder': placeholderText,
          'aria-multiline': 'true',
          autocapitalize: 'off',
          spellcheck: 'false',
        }),
      ]),
    })
  }, [placeholderText])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: editableCompartment.current.reconfigure([
        EditorView.editable.of(!disabled),
        EditorState.readOnly.of(disabled),
      ]),
    })
  }, [disabled])

  useEffect(() => {
    if (autoFocusKey === undefined || isTerminalFocused()) return
    viewRef.current?.focus()
  }, [autoFocusKey])

  const handleCompositionStart = () => onCompositionStart()
  const handleCompositionEnd = () => onCompositionEnd()
  const handleBlur = () => onBlur()

  return (
    <div
      ref={hostRef}
      data-agent-composer-editor
      className="relative flex min-w-0 flex-col overflow-hidden"
      style={{ minHeight, maxHeight }}
      onCompositionStart={handleCompositionStart}
      onCompositionEnd={handleCompositionEnd}
      onBlur={handleBlur}
    />
  )
})
