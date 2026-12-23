import { useId } from 'react'

/** Multi-tone status glyphs for dialog headers and toasts; inline line icons stay monochrome. */
export type StatusTone = 'error' | 'warning' | 'success' | 'info'

const GRADIENTS: Record<StatusTone, [string, string, string]> = {
  error: ['#ff9a8a', '#ff5555', '#d9364d'],
  warning: ['#ffe57d', '#ffb84d', '#ef8b2c'],
  success: ['#82f0a6', '#42d97b', '#1eab5b'],
  info: ['#93d4ff', '#5aa9ff', '#3b7cf0'],
}

const GLYPH: Record<StatusTone, string> = {
  error: '#ffffff',
  warning: '#6b3a00',
  success: '#0c4a2b',
  info: '#ffffff',
}

type Props = {
  tone: StatusTone
  size?: number
  className?: string
}

export function StatusIcon({ tone, size = 18, className }: Props) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const gradientId = `status-${tone}-${uid}`
  const [light, mid, deep] = GRADIENTS[tone]
  const glyph = GLYPH[tone]
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    >
      <defs>
        <linearGradient id={gradientId} x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={light} />
          <stop offset="0.55" stopColor={mid} />
          <stop offset="1" stopColor={deep} />
        </linearGradient>
      </defs>
      {tone === 'warning' ? (
        <>
          <path
            d="M10.37 4.35a1.9 1.9 0 0 1 3.26 0l7.86 13.9a1.85 1.85 0 0 1-1.63 2.75H4.14a1.85 1.85 0 0 1-1.63-2.75l7.86-13.9Z"
            fill={`url(#${gradientId})`}
          />
          <path
            d="M12 4.4c.62 0 1.1.32 1.42.88l6.64 11.75"
            stroke="#fff"
            strokeOpacity="0.45"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
          <path d="M12 8.4v4.9" stroke={glyph} strokeWidth="2.1" strokeLinecap="round" />
          <circle cx="12" cy="16.4" r="1.25" fill={glyph} />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="9.6" fill={`url(#${gradientId})`} />
          <path
            d="M6.6 7.6a7.6 7.6 0 0 1 4.9-2.4"
            stroke="#fff"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          {tone === 'error' ? (
            <>
              <path d="M12 6.9v5.9" stroke={glyph} strokeWidth="2.2" strokeLinecap="round" />
              <circle cx="12" cy="16.5" r="1.35" fill={glyph} />
            </>
          ) : tone === 'success' ? (
            <path
              d="m7.6 12.4 2.9 2.9 5.9-6.2"
              stroke={glyph}
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <>
              <circle cx="12" cy="7.6" r="1.35" fill={glyph} />
              <path d="M12 11.1v6" stroke={glyph} strokeWidth="2.2" strokeLinecap="round" />
            </>
          )}
        </>
      )}
    </svg>
  )
}
