import { SettingReset } from './SettingsControls'
import { ICON_SET_ORDER, ICON_SETS, type IconSetId } from '../assets/fileIcons.generated'
import { ICON_THEME_OPTIONS, resolveIconName, type IconThemeId } from '../lib/iconTheme'
import { scopeSvgIds } from '../lib/svgIds'
import { useT } from '../i18n'
import { Icon } from './Icon'

type Props = {
  label?: string
  reset?: () => void
  value: IconThemeId
  onChange: (id: IconThemeId) => void
}

type PreviewFile = { name: string; isDir?: boolean; isOpen?: boolean }

const PREVIEW_FILES: PreviewFile[] = [
  { name: 'index.ts' },
  { name: 'styles.css' },
  { name: 'README.md' },
  { name: 'package.json' },
  { name: 'notes.txt' },
  { name: 'src', isDir: true, isOpen: true },
]

/** One symbol per distinct icon in the six-sample strip, so the picker never mounts a full set. */
const PREVIEW = Object.fromEntries(
  ICON_SET_ORDER.map((setId) => {
    const icons = new Map<string, { icon: string; viewBox: string; body: string }>()
    const samples = PREVIEW_FILES.map((file) => {
      const icon = resolveIconName(file.name, !!file.isDir, !!file.isOpen, setId)
      if (!icons.has(icon)) {
        icons.set(icon, {
          icon,
          viewBox: ICON_SETS[setId].viewBoxes[icon] ?? '0 0 16 16',
          body: scopeSvgIds(ICON_SETS[setId].sprite[icon], `icon-preview-${setId}-${icon}`),
        })
      }
      return icon
    })
    return [setId, { samples, icons: [...icons.values()] }]
  }),
) as Record<IconSetId, { samples: string[]; icons: { icon: string; viewBox: string; body: string }[] }>

function PreviewIcon({ setId, icon, isDir }: { setId: IconSetId; icon: string; isDir?: boolean }) {
  const color = ICON_SETS[setId].mono ? (isDir ? 'var(--c-accent)' : 'var(--c-muted)') : undefined
  return (
    <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden="true" style={{ flex: '0 0 auto', color }}>
      <use href={`#icon-preview-${setId}-${icon}`} />
    </svg>
  )
}

export function IconThemePicker({ value, onChange, label, reset }: Props) {
  const t = useT()

  return (
    <div data-setting={label} className="border-b border-line/60 px-4 py-3">
      <svg aria-hidden="true" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
        <defs>
          {ICON_SET_ORDER.flatMap((setId) =>
            PREVIEW[setId].icons.map((icon) => (
              <symbol
                key={`${setId}-${icon.icon}`}
                id={`icon-preview-${setId}-${icon.icon}`}
                viewBox={icon.viewBox}
                dangerouslySetInnerHTML={{ __html: icon.body }}
              />
            )),
          )}
        </defs>
      </svg>

      <div className="mb-2 flex min-h-5 items-center gap-1 text-sm text-fg">{t('settings.files.iconTheme')}
        {label && <SettingReset label={label} reset={reset} />}
      </div>
      <div
        role="group"
        aria-label={t('settings.files.iconTheme')}
        className="grid grid-cols-2 gap-2 lg:grid-cols-3"
      >
        {ICON_THEME_OPTIONS.map((option) => {
          const active = value === option.id
          const setId = option.id
          return (
            <button
              key={option.id}
              type="button"
              aria-label={t(option.labelKey)}
              aria-pressed={active}
              onClick={() => onChange(option.id)}
              className={`min-w-0 rounded-[var(--r-control)] border p-2 text-left transition-colors duration-fast focus-visible:border-accent ${
                active
                  ? 'border-accent bg-accent/12'
                  : 'border-line bg-bg/40 hover:bg-hover'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`truncate text-xs font-medium ${active ? 'text-accent' : 'text-fg'}`}>
                  {t(option.labelKey)}
                </span>
                <span className="flex h-3 w-3 shrink-0 items-center justify-center text-accent">
                  {active ? <Icon name="check" size={11} /> : null}
                </span>
              </div>
              <div aria-hidden="true" className="mt-1.5 grid grid-cols-3 gap-1 rounded-inline border border-line/50 bg-bg/50 p-1.5">
                {PREVIEW_FILES.map((file, index) => (
                  <div key={file.name} className="flex min-h-[25px] min-w-0 flex-col items-center justify-center gap-0.5">
                    {setId !== 'none' && (
                      <PreviewIcon setId={setId} icon={PREVIEW[setId].samples[index]} isDir={file.isDir} />
                    )}
                    <span className="max-w-full truncate text-[9px] leading-none text-muted/70">{file.name}</span>
                  </div>
                ))}
              </div>
              <div className="mt-1 truncate text-[10px] text-muted/70">{t(option.hintKey)}</div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
