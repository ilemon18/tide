import { useEffect, useMemo, useState } from 'react'
import { ICON_SETS, type IconSetId } from '../assets/fileIcons.generated'
import { isIconThemeId } from '../lib/iconTheme'
import { useSettings } from '../store/settings'
import { scopeSvgIds } from '../lib/svgIds'

/**
 * An SVG sprite carries every symbol of the current icon set: defined once per page, icons use <use>,
 * saving both DOM and strings. Switching sets swaps the whole block (symbol ids include the set name so
 * nothing collides with leftovers), and the markup is built once.
 */
export function FileIconSprite() {
  const stored = useSettings((s) => s.iconTheme)
  const iconTheme = isIconThemeId(stored) ? stored : 'material'

  const [loaded, setLoaded] = useState<{ id: IconSetId; symbols: Record<string, string> }>()
  useEffect(() => {
    if (iconTheme === 'none') return
    let cancelled = false
    void ICON_SETS[iconTheme].load().then(module => {
      if (!cancelled) setLoaded({ id: iconTheme, symbols: module.default })
    }).catch(error => console.error('[Tide] file icons unavailable', error))
    return () => { cancelled = true }
  }, [iconTheme])

  const markup = useMemo(() => {
    if (iconTheme === 'none') return ''
    const set = ICON_SETS[iconTheme]
    const symbols = loaded?.id === iconTheme ? { ...set.preview, ...loaded.symbols } : set.preview
    return Object.entries(symbols)
      // Each icon keeps its own canvas size so 24/32/512-canvas icons aren't cropped
      .map(
        ([name, inner]) =>
          `<symbol id="fis-${iconTheme}-${name}" viewBox="${set.viewBoxes[name] ?? '0 0 16 16'}">${scopeSvgIds(inner, `fis-${iconTheme}-${name}`)}</symbol>`,
      )
      .join('')
  }, [iconTheme, loaded])

  return (
    <svg
      aria-hidden="true"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}