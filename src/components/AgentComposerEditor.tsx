import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { Compartment, EditorState, Prec, RangeSetBuilder, StateField, type Extension } from '@codemirror/state'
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
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import type { AgentContextAttachment } from '../lib/ipc'
import { expandPasteTokens, pastedTextLineCount } from '../lib/agentPaste'
import { useLocale, useT } from '../i18n'

export type AgentComposerEditorHandle = {
  focus: () => void
  setValue: (text: string, caret?: number) => void
}

type PasteResult = { token: string; text: string }

type Props = {
  value: string
  attachments?: AgentContextAttachment[]
  disabled?: boolean
  placeholder: string
  minHeight: number
  maxHeight: number
  autoFocusKey?: number | string
  onChange: (text: string, head: number) => void
  onSelection: (text: string, head: number) => void
  onPasteText?: (text: string, from: number, to: number) => PasteResult | null
  /** A pasted or dropped file: stored outside the draft, so it never enters the editor text. */
  onAttachFile?: (file: File) => Promise<boolean>
  onDropFile?: (path: string) => boolean | Promise<boolean>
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

function clipboardIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '12')
  svg.setAttribute('height', '12')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const rect = document.createElementNS(ns, 'rect')
  rect.setAttribute('x', '6')
  rect.setAttribute('y', '5')
  rect.setAttribute('width', '12')
  rect.setAttribute('height', '15')
  rect.setAttribute('rx', '2')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M9 5V3.5h6V5M9 10h6M9 14h6')
  svg.append(rect, path)
  return svg
}

class PasteWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly label: string,
    readonly removeLabel: string,
    readonly disabled: boolean,
    readonly remove: (id: string) => void,
  ) {
    super()
  }

  eq(other: WidgetType): boolean {
    return other instanceof PasteWidget && this.id === other.id && this.label === other.label &&
      this.removeLabel === other.removeLabel && this.disabled === other.disabled
  }

  toDOM(): HTMLElement {
    const chip = document.createElement('span')
    chip.className = 'mx-0.5 inline-flex max-w-full items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-panel-alt px-1.5 py-0.5 align-middle text-xs text-fg/80'
    chip.dataset.pasteId = this.id
    const icon = clipboardIcon()
    icon.classList.add('shrink-0', 'text-muted')
    const label = document.createElement('span')
    label.className = 'truncate whitespace-nowrap'
    label.textContent = this.label
    const button = document.createElement('button')
    button.type = 'button'
    button.disabled = this.disabled
    button.className = 'flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg disabled:cursor-not-allowed'
    button.setAttribute('aria-label', this.removeLabel)
    button.textContent = '×'
    button.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (!this.disabled) this.remove(this.id)
    })
    chip.append(icon, label, button)
    return chip
  }

  ignoreEvent(): boolean {
    return true
  }
}

function pasteDecorations(
  text: string,
  attachments: readonly AgentContextAttachment[],
  labels: { remove: string; disabled: boolean; removeById: (id: string) => void; lineLabel: (count: number) => string },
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
        labels.remove,
        labels.disabled,
        labels.removeById,
      ),
    }))
  }
  return builder.finish()
}

export const AgentComposerEditor = forwardRef<AgentComposerEditorHandle, Props>(function AgentComposerEditor({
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
  onDropFile,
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
  const onDropFileRef = useRef(onDropFile)
  const onRemovePastedTextRef = useRef(onRemovePastedText)
  const onKeyDownRef = useRef(onKeyDown)
  const attachmentsRef = useRef(attachments)
  const labelsRef = useRef({ remove: t('agent.context.remove'), lineLabel: (count: number) => t('agent.context.pastedText', { count }) })
  const formatCompartment = useRef(new Compartment())
  const placeholderCompartment = useRef(new Compartment())
  const editableCompartment = useRef(new Compartment())

  onChangeRef.current = onChange
  onSelectionRef.current = onSelection
  onPasteTextRef.current = onPasteText
  onAttachFileRef.current = onAttachFile
  onDropFileRef.current = onDropFile
  onRemovePastedTextRef.current = onRemovePastedText
  onKeyDownRef.current = onKeyDown
  attachmentsRef.current = attachments
  labelsRef.current = { remove: t('agent.context.remove'), lineLabel: (count: number) => t('agent.context.pastedText', { count }) }

  const pasteFormat = (locked: boolean): Extension[] => {
    const field = StateField.define<DecorationSet>({
      create: state => pasteDecorations(state.doc.toString(), attachmentsRef.current, {
        remove: labelsRef.current.remove,
        disabled: locked,
        removeById: id => onRemovePastedTextRef.current(id),
        lineLabel: labelsRef.current.lineLabel,
      }),
      update: (decorations, tr) => tr.docChanged
        ? pasteDecorations(tr.state.doc.toString(), attachmentsRef.current, {
            remove: labelsRef.current.remove,
            disabled: locked,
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
  }), [])

  useEffect(() => {
    const parent = hostRef.current
    if (!parent) return
    const state = EditorState.create({
      doc: value,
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
          if (update.docChanged) onChangeRef.current(text, head)
          if (update.docChanged || update.selectionSet) onSelectionRef.current(text, head)
        }),
        EditorView.domEventHandlers({
          paste(event, view) {
            const clipboard = event.clipboardData
            if (!clipboard) return false
            // An image on the clipboard is a File, not text: hand it to the attachment path. Done
            // before the text branch because the old code returned early on any file, silently
            // dropping screenshots.
            const image = [...clipboard.files].find(item => item.type.startsWith('image/'))
            if (image) {
              const store = onAttachFileRef.current
              if (!store) return false
              event.preventDefault()
              void store(image)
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
              onChangeRef.current(next, from + result.token.length)
              onSelectionRef.current(next, from + result.token.length)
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
    if (!isTerminalFocused()) view.focus()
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
      onDragOver={(event) => {
        // Only file drags are ours; a text drag keeps the editor's own caret behaviour.
        if (!onDropFile || disabled || !event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        if (!onDropFile || disabled) return
        const file = event.dataTransfer.files?.[0]
        if (!file) return
        event.preventDefault()
        // A native OS drag carries the real path; a browser-created File does not, so fall back to
        // reading its bytes and storing a copy.
        const path = (file as File & { path?: string }).path
        if (path) void onDropFile(path)
        else if (onAttachFile) void onAttachFile(file)
      }}
    />
  )
})
