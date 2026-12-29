import { useMemo, useSyncExternalStore } from 'react'

export const modules = ['lsp', 'problems', 'tests', 'run'] as const
export type Module = (typeof modules)[number]
let revision = 0
const event = 'tide:project-tools'
const key = (root: string) => 'tide:tools:v1:' + root

export function enabled(raw: string) {
  const selected = new Set(raw.split(','))
  return modules.filter((m) => selected.has(m) && (m !== 'problems' || selected.has('lsp')))
}

function watch(listener: () => void) {
  window.addEventListener(event, listener)
  return () => window.removeEventListener(event, listener)
}

export function useModules(root: string | null) {
  const snapshot = useMemo(() => {
    let version = -1
    let cached = ''
    return () => {
      if (version !== revision) {
        version = revision
        try {
          cached = root ? (localStorage.getItem(key(root)) ?? '') : ''
        } catch {
          cached = ''
        }
      }
      return cached
    }
  }, [root])
  const raw = useSyncExternalStore(watch, snapshot)
  return useMemo(() => enabled(raw), [raw])
}

export function toggle(root: string, module: Module, on: boolean) {
  const selected = new Set(enabled(localStorage.getItem(key(root)) ?? ''))
  if (on) selected.add(module)
  else selected.delete(module)
  localStorage.setItem(key(root), enabled([...selected].join(',')).join(','))
  revision++
  window.dispatchEvent(new Event(event))
}
