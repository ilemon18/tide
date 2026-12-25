import { useShallow } from 'zustand/react/shallow'
import { useT } from '../i18n'
import { useEffect, useState } from 'react'
import { useSettings } from '../store/settings'
import limits from '../lib/gitPreviewLimits.json'
import { Card, Row, settingsInput } from './SettingsControls'

function PreviewNumber({ value, min, max, label, onSave }: { value: number; min: number; max: number; label: string; onSave: (value: number) => void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const save = () => { const parsed = draft.trim() ? Number(draft) : value; const next = Number.isFinite(parsed) ? Math.round(Math.min(max, Math.max(min, parsed))) : value; setDraft(String(next)); if (next !== value) onSave(next) }
  return <input type="number" aria-label={label} className={`${settingsInput.replace('w-full', '')} w-24 text-right`} min={min} max={max} value={draft} onChange={event => setDraft(event.target.value)} onBlur={save} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); save() } if (event.key === 'Escape') setDraft(String(value)) }} />
}

export function GitPreviewSettings() {
  const t = useT()
  const settings = useSettings(useShallow(s => ({
    patch: s.patch,
    gitDiffPreviewBytes: s.gitDiffPreviewBytes,
    gitDiffPreviewLines: s.gitDiffPreviewLines,
    lightweightMode: s.lightweightMode,
  })))
  return <Card title={t('git.preview.title')}>
    <Row label={t('git.preview.size')}><label className="flex items-center gap-2 text-xs text-muted"><PreviewNumber label={t('git.preview.size')} min={limits.bytes.min / 1024} max={limits.bytes.max / 1024} value={settings.gitDiffPreviewBytes / 1024} onSave={value => settings.patch({ gitDiffPreviewBytes: value * 1024 })} />KB</label></Row>
    <Row label={t('git.preview.lines')}><PreviewNumber label={t('git.preview.lines')} min={limits.lines.min} max={limits.lines.max} value={settings.gitDiffPreviewLines} onSave={value => settings.patch({ gitDiffPreviewLines: value })} /></Row>
    {settings.lightweightMode ? <p className="px-4 py-3 text-2xs text-muted">{t('git.preview.light', { size: Math.floor(settings.gitDiffPreviewBytes / limits.lightDivisor / 1024), lines: Math.floor(settings.gitDiffPreviewLines / limits.lightDivisor) })}</p> : null}
  </Card>
}
