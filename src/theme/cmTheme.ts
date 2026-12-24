import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting, type TagStyle } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import type { Palette } from './palettes'
import { SYNTAX_RULES } from './syntax'

export const LINE_NUMBER_FONT_SIZE = '0.82em'

export type EditorAppearance = {
  fontFamily: string
  fontSize: number
  lineHeight: number
  fontWeight: number
  fontItalic: boolean
}

/**
 * Build the CodeMirror theme + syntax highlighting from a palette.
 * Theme switches reconfigure through a Compartment, without rebuilding the EditorState (undo
 * history survives).
 */
export function buildEditorTheme(p: Palette, look: EditorAppearance): Extension {
  const ui = p.ui
  const s = p.syntax
  // Dark themes keep gutter text legible: lift the muted tone toward the foreground instead of
  // dimming it with alpha, which left line numbers and fold arrows nearly invisible on dark surfaces.
  const gutterColor = p.dark
    ? `color-mix(in srgb, ${ui.muted} 85%, ${ui.fg})`
    : `${ui.muted}66`

  const theme = EditorView.theme(
    {
      '&': {
        color: ui.fg,
        backgroundColor: ui.bg,
        height: '100%',
        fontSize: `${look.fontSize}px`,
      },
      '.cm-scroller': {
        fontFamily: look.fontFamily,
        fontWeight: String(look.fontWeight),
        fontStyle: look.fontItalic ? 'italic' : 'normal',
        lineHeight: String(look.lineHeight),
        overflow: 'auto',
      },
      '.cm-content': {
        caretColor: ui.accent,
        paddingTop: '6px',
        // Keep just a little breathing room: no full-screen blank below the last line when scrolled
        paddingBottom: '8px',
      },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: ui.accent, borderLeftWidth: '2px' },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: `${ui.selection} !important`,
      },
      '.cm-activeLine': { backgroundColor: `${ui.hover}66` },
      // Line numbers: one size smaller, gray, right-aligned, and as unobtrusive as in VSCode
      '.cm-gutters': {
        backgroundColor: ui.bg,
        color: gutterColor,
        border: 'none',
        paddingLeft: '4px',
        paddingRight: '2px',
        userSelect: 'none',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        // One size smaller than the text, right-aligned. The line height must be spelled out in px
        // matching the text, otherwise a smaller font with a relative line height puts the digits
        // high or low in the line box and they no longer line up with the code.
        padding: '0 8px 0 6px',
        minWidth: '34px',
        fontSize: LINE_NUMBER_FONT_SIZE,
        lineHeight: `${Math.round(look.fontSize * look.lineHeight)}px`,
        textAlign: 'right',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'transparent',
        color: p.dark ? `${ui.fg}cc` : `${ui.fg}99`,
      },
      // Fold gutter: vertically centered, width is the arrow's own 16px hit area
      '.cm-foldGutter .cm-gutterElement': {
        color: gutterColor,
        padding: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: ui.panelAlt,
        border: `1px solid ${ui.border}`,
        color: ui.muted,
      },
      '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: `${ui.accent}33`,
        outline: `1px solid ${ui.accent}66`,
      },
      '.cm-content .cm-nonmatchingBracket, .cm-content .cm-nonmatchingBracket span': { color: ui.danger },
      // Syntax highlighting may nest its own colored span inside a bracket decoration.
      // Paint the glyph itself, while leaving mismatch diagnostics above these rules.
      '.cm-rainbow-bracket-0, .cm-rainbow-bracket-0 span': { color: p.syntax.type },
      '.cm-rainbow-bracket-1, .cm-rainbow-bracket-1 span': { color: p.syntax.string },
      '.cm-rainbow-bracket-2, .cm-rainbow-bracket-2 span': { color: p.syntax.keyword },
      '.cm-rainbow-bracket-3, .cm-rainbow-bracket-3 span': { color: p.syntax.number },
      '.cm-rainbow-bracket-4, .cm-rainbow-bracket-4 span': { color: p.syntax.function },
      '.cm-rainbow-bracket-5, .cm-rainbow-bracket-5 span': { color: ui.accent },
      '.cm-selectionMatch': { backgroundColor: `${ui.accent}22` },
      '.cm-searchMatch': { backgroundColor: `${ui.warning}44`, outline: `1px solid ${ui.warning}66` },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: `${ui.warning}77` },
      '.cm-panels': { backgroundColor: ui.panel, color: ui.fg, borderColor: ui.border },
      '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${ui.border}` },
      '.cm-panel.cm-search': {
        padding: '6px 8px',
        fontFamily: look.fontFamily,
        fontSize: '12px',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px',
        alignItems: 'center',
      },
      '.cm-panel.cm-search input, .cm-panel.cm-search button': {
        backgroundColor: ui.panelAlt,
        color: ui.fg,
        border: `1px solid ${ui.border}`,
        borderRadius: '4px',
        padding: '2px 6px',
        outline: 'none',
      },
      '.cm-panel.cm-search button:hover': { backgroundColor: ui.active },
      '.cm-panel.cm-search label': { color: ui.muted },
      '.cm-tooltip': {
        backgroundColor: ui.panel,
        border: `1px solid ${ui.border}`,
        color: ui.fg,
        borderRadius: '6px',
      },
      '.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: ui.active,
        color: ui.fg,
      },
      // Line-level colors used by the diff view
      '.cm-diff-add': { backgroundColor: `${p.terminal.green}22` },
      '.cm-diff-del': { backgroundColor: `${p.terminal.red}22` },
      '.cm-diff-hunk': { backgroundColor: `${p.terminal.blue}1f`, color: p.terminal.blue },
      '.cm-diff-meta': { color: ui.muted },

      // Conflict resolution view: current (ours) greenish, incoming (theirs) bluish, base in gray
      '.cm-conflict-ours': {
        backgroundColor: `${p.terminal.green}2b`,
        borderLeft: `3px solid ${p.terminal.green}`,
      },
      '.cm-conflict-theirs': {
        backgroundColor: `${p.terminal.blue}2b`,
        borderLeft: `3px solid ${p.terminal.blue}`,
      },
      '.cm-conflict-base': {
        backgroundColor: `${ui.muted}18`,
        borderLeft: `3px solid ${ui.muted}66`,
        color: `${ui.fg}bb`,
      },
      '.cm-conflict-marker': {
        backgroundColor: `${ui.warning}20`,
        color: `${ui.muted}`,
        fontWeight: '600',
      },
      '.cm-conflict-start': {
        borderTop: `1px solid ${ui.warning}66`,
      },
      '.cm-conflict-end': {
        borderBottom: `1px solid ${ui.warning}66`,
      },
      '.cm-conflict-sep': {
        color: `${ui.muted}`,
      },
      '.cm-conflict-lens': {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        minHeight: '20px',
        padding: '1px 8px',
        userSelect: 'none',
        fontSize: '11px',
        lineHeight: '1.4',
        whiteSpace: 'nowrap',
        backgroundColor: `${ui.panelAlt}`,
        borderBottom: `1px solid ${ui.border}`,
      },
      '.cm-conflict-lens-actions': {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
      },
      '.cm-conflict-btn': {
        border: `1px solid ${ui.border}`,
        borderRadius: '3px',
        backgroundColor: ui.panelAlt,
        color: ui.fg,
        padding: '1px 6px',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 'inherit',
      },
      '.cm-conflict-btn:hover': {
        backgroundColor: ui.hover,
        borderColor: ui.accent,
      },
      '.cm-conflict-hint': {
        color: ui.muted,
        marginLeft: '2px',
      },
      '.cm-conflict-line-actions': {
        display: 'none',
        alignItems: 'center',
        marginLeft: '8px',
        verticalAlign: 'middle',
        userSelect: 'none',
      },
      '.cm-line:hover .cm-conflict-line-actions': {
        display: 'inline-flex',
      },
      '.cm-conflict-line-btn': {
        border: `1px solid ${ui.border}`,
        borderRadius: '3px',
        backgroundColor: ui.panelAlt,
        color: ui.fg,
        padding: '0 5px',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: '10px',
        lineHeight: '16px',
      },
      '.cm-conflict-line-btn:hover': {
        backgroundColor: ui.hover,
        borderColor: ui.accent,
      },
      '.cm-readonly .cm-cursor': { display: 'none' },
    },
    { dark: p.dark },
  )

  // Tag groups come from theme/syntax.ts: the diff view colors with the same rules, so colors do not drift
  const highlight = HighlightStyle.define(
    SYNTAX_RULES.map((rule): TagStyle => {
      const spec: TagStyle = { tag: rule.tags }
      if (rule.color) spec.color = s[rule.color]
      if (rule.bold) spec.fontWeight = String(Math.min(900, look.fontWeight + 200))
      if (rule.italic) spec.fontStyle = 'italic'
      if (rule.underline) spec.textDecoration = 'underline'
      return spec
    }),
  )

  return [theme, syntaxHighlighting(highlight)]
}
