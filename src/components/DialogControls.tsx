const dialogActionBase =
  'flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-tab)] border px-3.5 text-sm leading-none transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40'

/** Shared modal frame without a fill; pair with exactly one background token. */
export const dialogFrame = 'overflow-hidden rounded-dialog border border-line-soft shadow-dialog'

/** Shared modal surface with the default opaque popup fill. */
export const dialogSurface = `${dialogFrame} bg-popup`

export const dialogHeader = 'flex shrink-0 items-center gap-2 border-b border-line px-4 py-3'
export const dialogTitle = 'min-w-0 flex-1 truncate text-md font-semibold text-fg'

export const dialogFooter =
  'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3'
export const dialogFooterBetween =
  'flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3'
export const dialogFooterStart =
  'flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-4 py-3'

export const dialogIconButton =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'

export const dialogSecondaryButton = `${dialogActionBase} border-line bg-transparent text-fg/80 hover:bg-hover hover:text-fg`
export const dialogPrimaryButton = `${dialogActionBase} border-transparent bg-accent font-semibold text-accent-fg hover:brightness-105 active:brightness-95`
export const dialogDangerButton = `${dialogActionBase} border-transparent bg-danger font-semibold text-accent-fg hover:brightness-105 active:brightness-95`
export const dialogDangerSecondaryButton = `${dialogActionBase} border-line bg-transparent text-danger hover:border-danger/40 hover:bg-danger/10`
export const dialogDangerQuietButton = `${dialogActionBase} border-transparent bg-transparent text-danger hover:bg-danger/10 active:bg-danger/15`
export const dialogGhostButton =
  'flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-[var(--r-tab)] px-3.5 text-sm font-medium text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'
