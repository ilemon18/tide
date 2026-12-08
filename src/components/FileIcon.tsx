import { ICON_SETS } from '../assets/fileIcons.generated'
import { DEFAULT_ICON_THEME, isIconThemeId, resolveIconName } from '../lib/iconTheme'
import { useSettings } from '../store/settings'

type Props = {
  name: string
  isDir?: boolean
  isOpen?: boolean
  size?: number
  className?: string
}

export function FileIcon({ name, isDir = false, isOpen = false, size = 16, className }: Props) {
  const stored = useSettings((s) => s.iconTheme)
  const iconTheme = isIconThemeId(stored) ? stored : DEFAULT_ICON_THEME
  // Plain text mode: no slot. A blank block shifts the whole name right and looks like extra indent;
  // return null so the name left-aligns into the icon's place.
  if (iconTheme === 'none') return null

  const icon = resolveIconName(name, isDir, isOpen, iconTheme)
  const set = ICON_SETS[iconTheme]
  // Monochrome sets color via currentColor: accent for folders, secondary foreground for files
  const color = set.mono ? (isDir ? 'var(--c-accent)' : 'var(--c-muted)') : undefined

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden="true"
      style={{ flex: '0 0 auto', color }}
    >
      <use href={`#fis-${iconTheme}-${icon}`} />
    </svg>
  )
}
