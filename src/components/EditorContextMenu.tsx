import { useT } from '../i18n'
import { useShortcut } from '../lib/useShortcut'
import type { Tab } from '../store/tabs'
import type { CursorSymbol } from '../editor/references'
import { ContextMenu } from './ContextMenu'

type Props = {
  x: number
  y: number
  tab: Tab
  formatting: boolean
  symbol: CursorSymbol | null
  onFormat: () => void
  onFindReferences: () => void
  onClose: () => void
}

/** VS Code-style editor menu. Keep this narrow until the rest of the edit actions exist. */
export function EditorContextMenu({
  x, y, tab, formatting, symbol, onFormat, onFindReferences, onClose,
}: Props) {
  const t = useT()
  const shortcut = useShortcut('editor.format')
  const disabled = formatting || tab.readOnly
  return (
    <ContextMenu
      x={x}
      y={y}
      onClose={onClose}
      items={[
        {
          label: t('commands.editor.findReferences'),
          description: symbol ? symbol.name : t('editor.referencesNoSymbol'),
          disabled: !symbol,
          onClick: onFindReferences,
        },
        { type: 'separator' },
        {
          label: t('commands.editor.format'),
          description: tab.readOnly ? t('editor.formatReadOnly') : undefined,
          shortcut: shortcut || undefined,
          disabled,
          onClick: onFormat,
        },
      ]}
    />
  )
}
