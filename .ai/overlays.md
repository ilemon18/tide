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

The shared primitives in `src/components/overlay` own behavior; `src/styles/overlays.css` and theme tokens from
[themes.md](./themes.md) own geometry and appearance. Feature dialogs compose `ModalOverlay`, `AlertOverlay`,
`QuickOverlay` or `MediaOverlay` with `DialogParts` and `Button`; they do not write scrims, modal z-indexes, focus
traps or top-level Escape listeners.

- **Modal**: task forms, pickers and read-only results. They use `role="dialog"`, trap focus, restore the trigger,
  only scroll the body and cap height/width through the shared size presets.
- **Alert**: irreversible or otherwise important decisions. They use `role="alertdialog"`, describe the consequence
  and focus Cancel by default when destructive. Enter shortcuts never confirm a dangerous action.
- **Quick**: top-anchored keyboard pickers such as Quick Open, command palette, projects and favorites. They keep
  search focus and arrow/Enter behavior while sharing the modal layer stack. Filter open and recent projects by name or path. Focused buttons keep Enter, including Open Folder. Let the shared layer capture prior focus before focusing quick search fields.
- **Popover/menu**: anchored, non-modal choices and context menus. They use `popup` surface/shadow tokens without
  an outer border, register Escape ordering through `useDismissLayer`, and do not trap Tab. The timed Git action
  prompt remains Run/Cancel-only by intentional contract.
- **Media**: image/attachment preview uses the stronger media scrim on a full viewport stage rather than a dialog
  card.

Layer order is creation/nesting order, not effect order; Escape reaches only the newest top layer. A lower modal is
`inert` while a child is open; toasts stay portaled outside the inert app root so they remain interactive above it. `canDismiss` and `onRequestClose` guard busy or IME-sensitive states; backdrop
dismissal is opt-in and unsafe for dirty forms. Global shortcut dispatch checks the overlay stack, and closing
returns focus to the trigger when it still exists.

Visual limits live in `src/styles/overlays.css`: widths are confirm 380, form 480, standard 640, wide 800 and
workspace 1000. Auto-height task dialogs have viewport-capped minimum heights of 280, 360, 440 and 520 px
for form through workspace. Quick panels start at 320 px within their viewport cap. Confirmations, alerts,
simple prompts and shortcut recording stay compact. Keep fixed presets across loading, error and result states.
The standard maximum height is `min(86dvh, 760px)`. Buttons are 32 px (28 px compact). Surfaces use
background, elevation and spacing instead of decorative borders; separators are reserved for structural data rows
and editable fields. Busy buttons retain their dimensions and accessible name. Button variants are primary, secondary, outline, quiet, danger and danger-quiet, with one primary action
per view. `scripts/overlay-guards.mjs` (`pnpm check:overlays`) and `Overlay.test.tsx` protect the shared ownership and interaction contract.
