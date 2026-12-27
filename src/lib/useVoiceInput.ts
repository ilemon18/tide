import { useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { t } from '../i18n'
import { api, errorCode, errorText } from './ipc'
import { voiceBase } from './agentVoice'
import { budget } from './memoryBudget'

type Progress = { id: string; ms: number; level: number; processing?: boolean }
type State = {
  phase: 'idle' | 'setup' | 'waiting' | 'recording' | 'processing' | 'failed' | 'ready'
  ms?: number
  levels?: number[]
  error?: string
  retry?: boolean
  device?: boolean
  text?: string
}
type Task = { id: string; stop?: () => void; timer?: number }
let approved = ''

export function useVoiceInput(owner: string, insert?: (text: string, manual: boolean) => boolean) {
  const [state, set] = useState<State>({ phase: 'idle' })
  const task = useRef<Task | null>(null)
  const live = useRef(owner)
  const apply = useRef(insert)
  apply.current = insert
  function cancel() {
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
      if (document.hidden) cancel()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      live.current = ''
      document.removeEventListener('visibilitychange', hide)
      cancel()
    }
  }, [owner])

  async function start(retry = false) {
    if (!owner || owner !== live.current || (task.current && (!retry || !task.current.timer))) return
    const { agentVoice: config, customProviders, flushAsync } = useSettings.getState()
    const base = voiceBase(config, customProviders)
    if (!base) {
      cancel()
      set({ phase: 'setup' })
      return
    }
    const current: Task = { id: retry && task.current ? task.current.id : crypto.randomUUID() }
    clearTimeout(task.current?.timer)
    task.current = current
    const valid = () => task.current === current && owner === live.current
    set({ phase: 'waiting' })
    try {
      const identity = JSON.stringify([base, config])
      if (approved !== identity) {
        const ok = await useUi
          .getState()
          .confirm({
            title: t('voice.title'),
            message: t('voice.consent', { host: new URL(base).host, model: config.model }),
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
        if (p.processing) set({ phase: 'processing' })
        else
          set((prev) =>
            prev.phase === 'processing'
              ? prev
              : {
                  phase: 'recording',
                  ms: p.ms,
                  levels: [...(prev.levels ?? []), p.level].slice(-budget.voiceLevels()),
                },
          )
      })
      if (!valid()) return stop()
      current.stop = stop
      const text = await api.voiceStart(current.id, config, base, retry)
      if (!valid()) return
      const applied = apply.current?.(text, false)
      task.current = null
      set(applied ? { phase: 'idle' } : { phase: 'ready', text })
    } catch (e) {
      if (!valid()) return
      const again = ['voice.network', 'voice.timeout'].includes(errorCode(e) ?? '')
      if (again)
        current.timer = window.setTimeout(() => {
          if (valid()) {
            task.current = null
            set((prev) => ({ ...prev, retry: false }))
          }
        }, 60000)
      else task.current = null
      set({ phase: 'failed', error: errorText(e), retry: again, device: errorCode(e) === 'voice.device' })
    } finally {
      current.stop?.()
      current.stop = undefined
    }
  }
  function finish() {
    if (state.phase !== 'recording' || !task.current) return
    set({ phase: 'processing' })
    const current = task.current
    void api.voiceFinish(current.id).catch(() => {
      if (task.current === current) cancel()
    })
  }
  function manual() {
    if (state.text && apply.current?.(state.text, true)) cancel()
    else set({ ...state, error: t('error.agent.requestTooLarge') })
  }
  return {
    state,
    start,
    finish,
    cancel,
    manual,
    setup: () => {
      cancel()
      set({ phase: 'setup' })
    },
  }
}
