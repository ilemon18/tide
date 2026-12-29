import { Compartment, StateEffect } from '@codemirror/state'
import { gutter, GutterMarker } from '@codemirror/view'
import { getEditorView } from '../editor/viewRef'
import { cacheEditorState, getEditorState } from '../editor/stateCache'
import { editorStateKey, useTabs } from '../store/tabs'
import { filtered, type Runner } from './runners'

export function testAt(rel: string, text: string, previous: string) {
  let runner: Runner, name: string | undefined
  if (rel.endsWith('.py')) {
    runner = 'Pytest'
    name = /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/.exec(text)?.[1]
  } else if (rel.endsWith('_test.go')) {
    runner = 'Go'
    name = /^func\s+(Test\w+)\s*\(/.exec(text)?.[1]
  } else if (rel.endsWith('.rs') && /#\[(?:\w+::)?test\]/.test(previous)) {
    runner = 'Cargo'
    name = /^\s*(?:async\s+)?fn\s+(\w+)/.exec(text)?.[1]
  } else if (/\.[cm]?[jt]sx?$/.test(rel)) {
    runner = 'Vitest'
    name = /^\s*(?:it|test)\s*\(\s*['"]([^'"]+)['"]/.exec(text)?.[1]
  } else return null
  if (!name) return null
  const command = filtered(runner, [{ file: rel, name, status: 'skipped', detail: '' }])
  if (!command) return null
  return {
    runner,
    command:
      runner === 'Cargo' ? 'cargo test ' + name : runner === 'Vitest' ? command.replace('"^(', '"(') : command,
  }
}

const slot = new Compartment()
class RunMarker extends GutterMarker {
  constructor(readonly label: string) {
    super()
  }
  toDOM() {
    const button = document.createElement('button')
    button.className = 'px-1 text-accent'
    button.title = this.label
    button.setAttribute('aria-label', this.label)
    button.textContent = '▷'
    return button
  }
}
export function mountGutter(root: string, label: string, select: (runner: Runner, command: string) => void) {
  const marker = new RunMarker(label)
  let release: (() => void) | undefined
  let stopped = false
  let retry = 0
  function mount() {
    if (stopped) return
    const state = useTabs.getState()
    const tab = state.tabs.find((t) => t.id === state.activeId)
    if (
      !tab ||
      tab.root !== root ||
      tab.kind !== 'file' ||
      tab.external ||
      tab.preview ||
      tab.tier !== 'full' ||
      !/\.(?:[cm]?[jt]sx?|py|rs|go)$/.test(tab.rel)
    )
      return
    const key = editorStateKey(tab.id, state.activeGroupId, state.groups)
    const view = getEditorView(state.activeGroupId)
    if (!view || getEditorState(key) !== view.state) {
      retry = window.setTimeout(mount, 160)
      return
    }
    function target(at: number) {
      const doc = view!.state.doc
      const line = doc.lineAt(at)
      if (line.length > 2048) return null
      return testAt(tab!.rel, line.text, line.number > 1 ? doc.line(line.number - 1).text : '')
    }
    const extension = gutter({
      lineMarker: (_, line) => (target(line.from) ? marker : null),
      domEventHandlers: {
        click: (_, line, event) => {
          const found = target(line.from)
          if (!found || stopped) return false
          event.preventDefault()
          select(found.runner, found.command)
          return true
        },
      },
    })
    view.dispatch({
      effects: slot.get(view.state)
        ? slot.reconfigure(extension)
        : StateEffect.appendConfig.of(slot.of(extension)),
    })
    release = () => {
      const cached = getEditorState(key)
      if (!cached || !slot.get(cached)) return
      const effects = slot.reconfigure([])
      if (view.state === cached && getEditorView(state.activeGroupId) === view) view.dispatch({ effects })
      else cacheEditorState(key, cached.update({ effects }).state)
    }
  }
  mount()
  return () => {
    stopped = true
    clearTimeout(retry)
    release?.()
  }
}
