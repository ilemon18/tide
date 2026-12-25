import { useState } from 'react'
import { useT } from '../i18n'

/** Scope a larger read to the selected revision and file, including when navigating back. */
export function usePreviewExpansion(key: string) {
  const [selection, setSelection] = useState({ key, expanded: false })
  if (selection.key !== key) setSelection({ key, expanded: false })
  const expanded = selection.key === key && selection.expanded
  const args: [expanded?: true] = expanded ? [true] : []
  return {
    expanded,
    args,
    expand: () => setSelection({ key, expanded: true }),
  }
}

export type PreviewExpansion = ReturnType<typeof usePreviewExpansion>

export function PreviewLimit({ expansion }: { expansion: PreviewExpansion }) {
  const t = useT()
  return <div className="flex min-h-0 flex-1 items-center justify-center p-4 text-xs text-muted">
    {expansion.expanded
      ? <span role="status">{t('diff.previewTooLarge')}</span>
      : <button type="button" className="cursor-pointer rounded px-3 py-2 text-accent hover:bg-hover"
          onClick={expansion.expand}>{t('diff.loadLarge')}</button>}
  </div>
}
