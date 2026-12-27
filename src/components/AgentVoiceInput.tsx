import { api, errorText } from '../lib/ipc'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import type { useVoiceInput } from '../lib/useVoiceInput'
import { copyText } from '../lib/clipboard'
import { budget } from '../lib/memoryBudget'
import { Button } from './Button'
import { Icon } from './Icon'

function duration(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function AgentVoiceInput({
  voice,
  test = false,
  onRecord,
}: {
  voice: ReturnType<typeof useVoiceInput>
  test?: boolean
  onRecord?: () => void
}) {
  const t = useT()
  const { state: s, cancel, finish, start, manual, setup } = voice
  const seconds = Math.floor((s.ms ?? 0) / 1000)
  const limit = budget.voiceSeconds()
  const recording = s.phase === 'recording'
  const failed = s.phase === 'failed'
  const ready = s.phase === 'ready'
  const levels = s.levels ?? []
  const bars = budget.voiceLevels()
  return (
    <div role="group" aria-label={t('voice.title')}
      className="grid min-w-0 flex-1 gap-2 rounded-lg bg-panel-alt p-2 text-xs">
      <div className="flex min-w-0 items-center gap-2">
        {recording ? (
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger" />
        ) : (
          <Icon name={failed || ready ? 'microphone' : 'spinner'} size={14}
            className={failed || ready ? 'text-muted' : 'motion-safe:animate-spin text-accent'} />
        )}
        <span role="status" className="min-w-0 break-words font-medium text-fg">
          {recording ? t('voice.recording') : failed || ready ? t('voice.title')
            : s.phase === 'processing' ? t('voice.processing') : t('voice.waiting')}
        </span>
        <span className="min-w-0 truncate text-muted" data-tip={s.model}>{s.model}</span>
        {recording && (
          <span role="timer" className={`ml-auto shrink-0 font-mono tabular-nums ${limit - seconds <= 30 ? 'text-danger' : 'text-fg'}`}>
            {duration(seconds)} <span className="text-muted">/ {duration(limit)}</span>
          </span>
        )}
      </div>
      {recording && (
        <div aria-hidden className="flex h-7 items-center justify-evenly gap-0.5 overflow-hidden">
          {Array.from({ length: bars }, (_, i) => {
            const level = levels[i - bars + levels.length]
            return <span key={i} className={`w-1 shrink rounded-full ${level == null ? 'bg-muted/25' : 'bg-accent'}`}
              style={{ height: Math.min(28, 3 + Math.sqrt(level ?? 0) * 36) }} />
          })}
        </div>
      )}
      {s.preview && (
        <div className="flex max-h-20 flex-col-reverse overflow-auto break-words text-sm">
          <span>{s.preview}</span>
        </div>
      )}
      {s.previewFailed && <span role="status" className="text-muted">{t('voice.previewFailed')}</span>}
      {s.error && <span role="status" className="break-words text-danger">{s.error}</span>}
      {ready && !test && !s.error && <span role="status">{t('voice.changed')}</span>}
      {s.text && <div className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-bg p-2 text-sm">{s.text}</div>}
      <div className="flex flex-wrap items-center gap-1">
        {!(failed && test) && <Button variant="quiet" size="sm" onClick={cancel}>
          {ready || failed ? t('common.close') : t('common.cancel')}
        </Button>}
        <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-1">
          {failed && test && <Button size="sm" variant="outline" onClick={cancel}>{t('voice.configure')}</Button>}
          {failed && !test && (
            <Button size="sm" variant={s.retry || s.device || s.recordAgain ? 'quiet' : 'primary'} onClick={setup}>
              {t('voice.configure')}
            </Button>
          )}
          {s.device && (
            <Button size="sm" variant="primary"
              onClick={() => void api.voicePrivacy().catch((e) => useUi.getState().toast(errorText(e), 'error'))}>
              {t('status.openSettingsTip')}
            </Button>
          )}
          {s.retry && <Button size="sm" variant="primary" onClick={() => void start(true)}>{t('voice.retry')}</Button>}
          {s.recordAgain && onRecord && (
            <Button size="sm" variant="primary" onClick={onRecord}>{t('voice.record')}</Button>
          )}
          {s.text && <Button size="sm" variant="outline" onClick={() => void copyText(s.text!, t('voice.title'))}>{t('agent.copy')}</Button>}
          {s.text && !test && <Button size="sm" variant="primary" onClick={manual}>{t('voice.insert')}</Button>}
          {recording && (
            <Button size="sm" variant="primary" icon={<Icon name="check" size={14} />} onClick={finish}>
              {t('voice.finish')}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
