import { api, errorText } from '../lib/ipc'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import type { useVoiceInput } from '../lib/useVoiceInput'
import { copyText } from '../lib/clipboard'
import { budget } from '../lib/memoryBudget'
import { Icon } from './Icon'

export function AgentVoiceInput({
  voice,
  test = false,
}: {
  voice: ReturnType<typeof useVoiceInput>
  test?: boolean
}) {
  const t = useT()
  const { state: s, cancel, finish, start, manual, setup } = voice
  const seconds = Math.floor((s.ms ?? 0) / 1000)
  const left = budget.voiceSeconds() - seconds
  const time = left <= 30 ? left : seconds
  return (
    <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-2 text-xs">
      {s.phase === 'recording' ? (
        <>
          <span className="size-2 rounded-full bg-danger" />
          <span className="font-mono tabular-nums">
            {left <= 30 && '−'}
            {String(Math.floor(time / 60)).padStart(2, '0')}:{String(time % 60).padStart(2, '0')}
          </span>
          <div aria-hidden className="flex h-6 min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
            {s.levels?.map((l, i) => (
              <span
                key={i}
                className="w-0.5 rounded-full bg-accent"
                style={{ height: Math.min(24, 2 + Math.sqrt(l) * 32) }}
              />
            ))}
          </div>
        </>
      ) : (
        <span role="status" className="max-h-20 min-w-0 flex-1 overflow-auto break-words">
          {s.error ??
            (s.phase === 'ready'
              ? test
                ? s.text
                : t('voice.changed')
              : s.phase === 'processing'
                ? t('voice.processing')
                : t('voice.waiting'))}
        </span>
      )}
      {s.phase === 'failed' && !test && <button onClick={setup}>{t('voice.configure')}</button>}
      {s.device && (
        <button
          onClick={() => void api.voicePrivacy().catch((e) => useUi.getState().toast(errorText(e), 'error'))}
        >
          {t('status.openSettingsTip')}
        </button>
      )}
      {s.retry && <button onClick={() => void start(true)}>{t('common.retry')}</button>}
      {s.text && <button onClick={() => void copyText(s.text!, t('voice.title'))}>{t('agent.copy')}</button>}
      {s.text && !test && <button onClick={manual}>{t('voice.insert')}</button>}
      <button onClick={cancel}>{t('common.cancel')}</button>
      {s.phase === 'recording' && (
        <button
          className="rounded-full bg-accent p-1 text-accent-fg"
          aria-label={t('voice.finish')}
          data-tip={t('voice.finish')}
          onClick={finish}
        >
          <Icon name="check" size={16} />
        </button>
      )}
    </div>
  )
}
