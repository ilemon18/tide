import { useEffect, useState } from 'react'

export function GitAvatar({ email, name }: { email: string; name: string }) {
  const [image, setImage] = useState<{ email: string; url: string } | null>(null)
  useEffect(() => {
    let alive = true
    setImage(null)
    const normalized = email.trim().toLowerCase()
    if (normalized && crypto.subtle) void crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized)).then(bytes => {
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
      if (alive) setImage({ email, url: `https://www.gravatar.com/avatar/${hash}?s=96&d=identicon` })
    }).catch(() => {})
    return () => { alive = false }
  }, [email])
  return <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded bg-panel-alt text-base font-semibold text-muted" aria-hidden="true">
    {name.trim().slice(0, 1).toUpperCase() || '?'}
    {image?.email === email ? <img className="absolute inset-0 h-full w-full object-cover" src={image.url} alt="" width={40} height={40} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImage(null)} /> : null}
  </span>
}
