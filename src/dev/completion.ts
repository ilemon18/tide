import type { CompletionSource } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
export const completions = new WeakMap<EditorView, CompletionSource>()
export const languageCompletion: CompletionSource = (context) =>
  context.view ? (completions.get(context.view)?.(context) ?? null) : null
