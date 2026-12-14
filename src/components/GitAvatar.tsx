import { useEffect, useState } from 'react'

/**
 * GitHub noreply addresses carry the numeric user id, so the photo needs no lookup:
 * `<id>+<login>@users.noreply.github.com`. Legacy `<login>@users.noreply.github.com` has no id.
 */
export function githubAvatarUrl(email: string): string | null {
  const match = /^(\d+)\+[^@]+@users\.noreply\.github\.com$/i.exec(email.trim().toLowerCase())
  return match ? `https://avatars.githubusercontent.com/u/${match[1]}?v=4&s=96` : null
}

/** Gravatar's identicon default is the GitHub-style fallback when no photo exists. */
export function gravatarAvatarUrl(hash: string): string {
  return `https://www.gravatar.com/avatar/${hash}?s=96&d=identicon`
}

export function GitAvatar({ email, name, size = 40, shape = 'square' }: {
  email: string
  name: string
  size?: number
  shape?: 'square' | 'circle'
}) {
  const [image, setImage] = useState<{ email: string; url: string } | null>(null)
  useEffect(() => {
    let alive = true
    setImage(null)
    const normalized = email.trim().toLowerCase()
    const direct = githubAvatarUrl(normalized)
    if (direct) {
      setImage({ email, url: direct })
      return () => { alive = false }
    }
    if (normalized && crypto.subtle) void crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized)).then(bytes => {
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
      if (alive) setImage({ email, url: gravatarAvatarUrl(hash) })
    }).catch(() => {})
    return () => { alive = false }
  }, [email])
  return <span
    className={`relative flex shrink-0 items-center justify-center overflow-hidden bg-panel-alt font-semibold text-muted ${shape === 'circle' ? 'rounded-full' : 'rounded'} ${size >= 32 ? 'text-base' : 'text-2xs'}`}
    style={{ width: size, height: size }}
    aria-hidden="true"
  >
    {name.trim().slice(0, 1).toUpperCase() || '?'}
    {image?.email === email ? <img className="absolute inset-0 h-full w-full object-cover" src={image.url} alt="" width={size} height={size} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImage(null)} /> : null}
  </span>
}
