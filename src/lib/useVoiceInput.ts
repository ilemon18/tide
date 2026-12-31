import { useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { t } from '../i18n'
import { api, errorCode, errorText } from './ipc'
import { setVoiceDraft, useVoiceDrafts, useVoicePreview } from './agentVoiceDraft'
import { voiceBase, type VoiceInsertResult } from './agentVoice'
import { budget } from './memoryBudget'

type Progress = { id: string } & (
  | { ms: number; level: number }
  | { preview: string }
  | { processing: true }
)
type State = {
  phase: 'idle' | 'setup' | 'waiting' | 'recording' | 'processing' | 'failed' | 'ready'
  model?: string
  ms?: number
  levels?: number[]
  preview?: string
  previewFailed?: boolean
  error?: string
  retry?: boolean
  device?: boolean
  recordAgain?: boolean
  text?: string
}
type Task = { id: string; stop?: () => void; timer?: number }
let approved = ''

export function useVoiceInput(
  owner: string,
  insert?: (text: string, manual: boolean) => VoiceInsertResult,
  setupTab?: string,
) {
  const editing = useVoiceDrafts((drafts) => !!setupTab && drafts.has(setupTab))
  const [state, set] = useState<State>({ phase: 'idle' })
  const task = useRef<Task | null>(null)
  const live = useRef(owner)
  const apply = useRef(insert)
  apply.current = insert
  function cancel() {
    if (setupTab && editing) setVoiceDraft(setupTab)
    resetSession()
  }
  function setup() {
    resetSession()
    if (setupTab) setVoiceDraft(setupTab, {})
    else set({ phase: 'setup' })
  }
  function resetSession() {
    const current = task.current
    task.current = null
    if (current) {
      current.stop?.()
      current.stop = undefined
      clearTimeout(current.timer)
      void api.voiceCancel(current.id).catch(() => {})
    }
    set({ phase: 'idle' })
  }
  useLayoutEffect(() => {
    live.current = owner
    function hide() {
      if (document.hidden) resetSession()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      live.current = ''
      document.removeEventListener('visibilitychange', hide)
      resetSession()
    }
  }, [owner])

  async function start(retry = false) {
    if (!owner || owner !== live.current || (task.current && (!retry || !task.current.timer))) return
    const { agentVoice: config, customProviders, flushAsync } = useSettings.getState()
    if (!config?.showButton) return
    const base = voiceBase(config, customProviders)
    if (!base) {
      setup()
      return
    }
    const current: Task = { id: retry && task.current ? task.current.id : crypto.randomUUID() }
    clearTimeout(task.current?.timer)
    task.current = current
    const valid = () => task.current === current && owner === live.current
    const model = config.model
    set({ phase: retry ? 'processing' : 'waiting', model })
    let submitted = false
    try {
      const preview = useVoicePreview.getState().enabled
      const identity = JSON.stringify([base, config, preview])
      if (approved !== identity) {
        const ok = await useUi
          .getState()
          .confirm({
            title: t('voice.title'),
            message: t(preview ? 'voice.previewConsent' : 'voice.consent', {
              host: new URL(base).host,
              model: config.model,
            }),
            confirmText: t('voice.record'),
          })
        if (!valid()) return
        if (!ok) return cancel()
        approved = identity
      }
      await flushAsync()
      if (!valid()) return
      const stop = await listen<Progress>('voice:progress', ({ payload: p }) => {
        if (!valid() || p.id !== current.id) return
        if ('processing' in p) set({ phase: 'processing', model })
        else if ('preview' in p) {
          if (!preview || retry) return
          set((prev) => {
            if (prev.phase !== 'recording') return prev
            if (!p.preview) return { ...prev, previewFailed: true }
            return { ...prev, preview: [prev.preview, p.preview].filter(Boolean).join(' ').slice(-1024) }
          })
        } else
          set((prev) =>
            prev.phase === 'processing'
              ? prev
              : {
                  ...prev,
                  phase: 'recording',
                  ms: p.ms,
                  levels: [...(prev.levels ?? []), p.level].slice(-budget.voiceLevels()),
                },
          )
      })
      if (!valid()) return stop()
      current.stop = stop
      submitted = true
      const text = await api.voiceStart(current.id, config, base, retry, preview && !retry)
      if (!valid()) return
      const applied = apply.current?.(text, false)
      task.current = null
      set(applied === true ? { phase: 'idle' } : {
        phase: 'ready', text, model, error: typeof applied === 'string' ? t(applied) : undefined,
      })
    } catch (e) {
      if (!valid()) return
      const code = errorCode(e)
      const again = submitted && ['voice.network', 'voice.timeout', 'voice.rateLimit'].includes(code ?? '')
      if (again)
        current.timer = window.setTimeout(() => {
          if (valid()) {
            task.current = null
            set((prev) => ({ ...prev, retry: false, recordAgain: true }))
          }
        }, 60000)
      else {
        if (retry) void api.voiceCancel(current.id).catch(() => {})
        task.current = null
      }
      set({
        phase: 'failed', model, error: errorText(e), retry: again,
        device: code === 'voice.device',
        recordAgain: code === 'voice.short' || code === 'voice.silent' || code === 'voice.missing' ||
          code === 'voice.focusLost' || code === 'voice.interrupted',
      })
    } finally {
      current.stop?.()
      current.stop = undefined
    }
  }
  function finish() {
    if (state.phase !== 'recording' || !task.current) return
    set({ phase: 'processing', model: state.model })
    const current = task.current
    void api.voiceFinish(current.id).catch(() => {
      if (task.current === current) cancel()
    })
  }
  function manual() {
    if (!state.text) return
    const result = apply.current?.(state.text, true)
    if (result === true) cancel()
    else set({ ...state, error: typeof result === 'string' ? t(result) : undefined })
  }
  const visibleState: State = editing ? { phase: 'setup' } : state
  return {
    state: visibleState,
    start,
    finish,
    cancel,
    manual,
    setup,
  }
}
