import { useT } from '../i18n'
import { useShortcut } from '../lib/useShortcut'
import { revealInFileManagerKey } from '../lib/revealLabel'
import type { Tab } from '../store/tabs'
import type { CursorSymbol } from '../editor/references'
import { ContextMenu } from './ContextMenu'

type Props = {
  x: number
  y: number
  tab: Tab
  editingDisabled: boolean
  formatting: boolean
  symbol: CursorSymbol | null
  hasSelection: boolean
  canFavorite: boolean
  isFavorite: boolean
  onToggleFavorite: () => void
  onSave: () => void
  onSaveWithoutFormatting: () => void
  onSaveAndFormat: () => void
  onFormat: () => void
  onDefinition: () => void
  onFindReferences: () => void
  onCopy: () => void
  onCut: () => void
  onPaste: () => void
  onCopyRelativePath: () => void
  onCopyAbsolutePath: () => void
  onRevealInFolder: () => void
  onClose: () => void
}

/** Editor actions and file operations for the active text tab. */
export function EditorContextMenu({
  x, y, tab, editingDisabled, formatting, symbol, hasSelection, canFavorite, isFavorite,
  onToggleFavorite, onSave, onSaveWithoutFormatting, onSaveAndFormat, onFormat, onDefinition, onFindReferences,
  onCopy, onCut, onPaste, onCopyRelativePath, onCopyAbsolutePath, onRevealInFolder, onClose,
}: Props) {
  const t = useT()
  const shortcut = useShortcut('editor.format')
  const definitionKey = useShortcut('editor.definition')
  const referencesKey = useShortcut('editor.findReferences')
  const disabled = formatting || editingDisabled
  return (
    <ContextMenu
      x={x}
      y={y}
      onClose={onClose}
      items={[
        { label: t('editor.context.cut'), disabled: !hasSelection || editingDisabled, onClick: onCut },
        { label: t('editor.context.copy'), disabled: !hasSelection, onClick: onCopy },
        { label: t('editor.context.paste'), disabled: editingDisabled, onClick: onPaste },
        { type: 'separator' },
        ...(canFavorite ? [{ label: t(isFavorite ? 'favorites.remove' : 'favorites.addCurrent'), onClick: onToggleFavorite }] : []),
        { label: t('common.save'), disabled: formatting || editingDisabled, onClick: onSave },
        ...(tab.kind === 'file'
          ? [{
              label: t('tabs.saveWithoutFormatting'),
              disabled: formatting || editingDisabled,
              onClick: onSaveWithoutFormatting,
            }]
          : []),
        ...(tab.kind === 'file' ? [{ label: t('tabs.saveAndFormat'), disabled: disabled || tab.readOnly, onClick: onSaveAndFormat }] : []),
        { type: 'separator' },
        { label: t('explorer.copyRelativePath'), disabled: tab.external || !tab.rel, onClick: onCopyRelativePath },
        { label: t('explorer.copyAbsolutePath'), disabled: !tab.root, onClick: onCopyAbsolutePath },
        { label: t(revealInFileManagerKey()), disabled: !tab.root, onClick: onRevealInFolder },
        { type: 'separator' },
        {
          label: t('commands.editor.definition'),
          shortcut: definitionKey || undefined,
          disabled: !symbol,
          onClick: onDefinition,
        },
        {
          label: t('commands.editor.findReferences'),
          shortcut: referencesKey || undefined,
          description: symbol ? symbol.name : t('editor.referencesNoSymbol'),
          disabled: !symbol,
          onClick: onFindReferences,
        },
        { type: 'separator' },
        {
          label: t('commands.editor.format'),
          description: tab.readOnly ? t('editor.formatReadOnly') : undefined,
          shortcut: shortcut || undefined,
          disabled: disabled || tab.kind !== 'file',
          onClick: onFormat,
        },
      ]}
    />
  )
}
