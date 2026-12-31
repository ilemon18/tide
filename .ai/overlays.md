---
summary: Shared dialogs, overlays and anchored popovers
scope:
  - .ai/overlays.md
  - src/components/overlay/**
  - src/components/Button.tsx
  - src/components/Fields.tsx
  - src/components/DialogParts.tsx
  - src/components/Dialogs.tsx
  - src/components/*Dialog*.tsx
  - src/components/Overlays.tsx
  - src/styles/overlays.css
keywords:
  - overlay
  - dialog
  - modal
  - popover
  - scrim
  - 弹窗
  - 浮层
---
# Dialogs and overlays

Compose `DialogParts` and `Button` with primitives from `src/components/overlay`. Place header navigation in `leading`, outside the decorative icon. Only the shared layer owns scrims, modal stacking, focus traps and global Escape. Use [theme](./themes.md) tokens and fixed size presets from `src/styles/overlays.css` across loading, errors and results. Keep alerts, confirmations, simple prompts and shortcut recording compact. One primary action per view. Busy buttons retain size and accessible names.

- `ModalOverlay` uses dialog semantics, traps focus and scrolls only the body.
- `AlertOverlay` uses alertdialog semantics and explains consequences. Focus Cancel for destructive actions. Enter shortcuts never confirm danger.
- `QuickOverlay` captures prior focus before focusing search. Keep arrows and Enter in search, but focused buttons own Enter. Filter open and recent projects by name or path.
- Nonmodal menus use `popup` tokens and `useDismissLayer` without trapping Tab. Timed Git prompts allow only Run/Cancel.
- `MediaOverlay` stages previews full viewport.

Stack by creation and nesting. Escape reaches only the newest top layer. Global shortcuts respect the stack. Mark parent modals inert and portal interactive toasts outside the inert root. Guard busy states and IME via `canDismiss` and `onRequestClose`. Opt into backdrop dismissal only for safe forms. Restore surviving triggers on close.
