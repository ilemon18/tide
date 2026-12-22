import { useCallback, useEffect, useRef, useState } from 'react'
import { useDismissLayer } from './overlay/useDismissLayer'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { Icon } from './Icon'
import {
  APPEARANCE_MODES,
  THEME_GROUPS,
  palettes,
  themeGroupSide,
  themeLabel,
  type AppearanceMode,
  type ThemeId,
} from '../theme/palettes'
import { useT, type MessageKey } from '../i18n'

const MENU_WIDTH = 188
const MARGIN = 8

/**
 * Holding an arrow key would switch themes on every repeat, and each apply rewrites CSS vars,
 * reconfigures the editor, notifies the native window, writes disk and broadcasts -- overlapping
 * applies step on each other. So only the highlight follows the cursor; the real apply is debounced
 * and settles 140ms after you stop.
 */
const PREVIEW_DELAY = 140

const APPEARANCE_LABELS: Record<AppearanceMode, MessageKey> = {
  system: 'settings.appearance.system',
  light: 'settings.appearance.light',
  dark: 'settings.appearance.dark',
}

const APPEARANCE_ICONS: Record<AppearanceMode, 'monitor' | 'sun' | 'moon'> = {
  system: 'monitor',
  light: 'sun',
  dark: 'moon',
}

/** One row of the menu: an appearance mode or one palette in a day / night slot */
type MenuItem =
  | { kind: 'mode'; mode: AppearanceMode }
  | { kind: 'theme'; id: ThemeId; side: 'light' | 'dark' }

/** Flat order: system/light/dark first, then the palettes by group; arrow keys walk this order */
const MENU_ITEMS: MenuItem[] = [
  ...APPEARANCE_MODES.map((mode): MenuItem => ({ kind: 'mode', mode })),
  ...THEME_GROUPS.flatMap((group) =>
    group.ids.map((id): MenuItem => ({ kind: 'theme', id, side: themeGroupSide(group.group) })),
  ),
]

function itemKey(item: MenuItem): string {
  return item.kind === 'mode' ? `mode:${item.mode}` : `theme:${item.side}:${item.id}`
}

const ROW_INDEX = new Map<string, number>(MENU_ITEMS.map((item, index) => [itemKey(item), index]))

export function ThemeMenu() {
  const t = useT()
  const menu = useUi((s) => s.themeMenu)
  const close = useUi((s) => s.closeThemeMenu)
  const appearance = useSettings((s) => s.appearance)
  const themeLight = useSettings((s) => s.themeLight)
  const themeDark = useSettings((s) => s.themeDark)
  const setAppearance = useSettings((s) => s.setAppearance)
  const setThemeFor = useSettings((s) => s.setThemeFor)

  const listRef = useRef<HTMLDivElement>(null)
  const cursorRef = useRef(0)
  const [cursor, setCursor] = useState(0)
  // The checkmark follows the cursor (the "about to apply / applied" choice) and skips the debounce
  const [picked, setPicked] = useState<string>(itemKey(MENU_ITEMS[0]))

  const pendingRef = useRef<MenuItem | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const snapshotRef = useRef<{
    appearance: AppearanceMode
    themeLight: string
    themeDark: string
  } | null>(null)

  const apply = useCallback(
    (item: MenuItem) => {
      if (item.kind === 'mode') setAppearance(item.mode)
      // Picking a palette also pins that side, so the click takes effect immediately
      else setThemeFor(item.side, item.id)
    },
    [setAppearance, setThemeFor],
  )

  const cancelPending = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    pendingRef.current = null
  }, [])

  /** Apply any pending preview right now (used on close / unmount) */
  const commit = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const next = pendingRef.current
    pendingRef.current = null
    if (next) apply(next)
  }, [apply])

  const cancelAndRestore = useCallback(() => {
    cancelPending()
    const snap = snapshotRef.current
    snapshotRef.current = null
    if (snap) {
      const current = useSettings.getState()
      const changed =
        current.appearance !== snap.appearance ||
        current.themeLight !== snap.themeLight ||
        current.themeDark !== snap.themeDark
      if (changed) {
        if (typeof current.patch === 'function') {
          current.patch({
            appearance: snap.appearance,
            themeLight: snap.themeLight,
            themeDark: snap.themeDark,
          })
        } else {
          if (current.themeLight !== snap.themeLight) setThemeFor('light', snap.themeLight)
          if (current.themeDark !== snap.themeDark) setThemeFor('dark', snap.themeDark)
          if (current.appearance !== snap.appearance) setAppearance(snap.appearance)
        }
      }
    }
    close()
  }, [cancelPending, close, setAppearance, setThemeFor])

  /** Preview a choice: checkmark updates at once, the apply is debounced so only the last one wins */
  const preview = useCallback(
    (item: MenuItem) => {
      setPicked(itemKey(item))
      pendingRef.current = item
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        const next = pendingRef.current
        pendingRef.current = null
        if (next) apply(next)
      }, PREVIEW_DELAY)
    },
    [apply],
  )

  // On open align the highlight to what is active now; on close flush the debounced preview
  useEffect(() => {
    if (!menu) {
      commit()
      snapshotRef.current = null
      return
    }
    const mode: AppearanceMode =
      appearance === 'light' || appearance === 'dark' ? appearance : 'system'
    snapshotRef.current = { appearance: mode, themeLight, themeDark }
    const index = Math.max(
      0,
      MENU_ITEMS.findIndex((item) =>
        item.kind === 'mode'
          ? item.mode === appearance
          : item.side === 'dark'
            ? item.id === themeDark
            : item.id === themeLight,
      ),
    )
    cursorRef.current = index
    setCursor(index)
    setPicked(itemKey(MENU_ITEMS[index]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu])

  useEffect(() => commit, [commit])

  useDismissLayer({ kind: 'popover', enabled: Boolean(menu), layerRef: listRef, onEscape: cancelAndRestore })

  // Up/Down move the highlight and preview; Enter commits and closes; Esc cancels and restores
  useEffect(() => {
    if (!menu) return
    const move = (delta: number) => {
      const next = Math.min(MENU_ITEMS.length - 1, Math.max(0, cursorRef.current + delta))
      if (next === cursorRef.current) return
      cursorRef.current = next
      setCursor(next)
      preview(MENU_ITEMS[next])
    }
    const onKey = (event: KeyboardEvent) => {
      // Every key only moves the highlight and resets the debounce: holding it does not switch themes
      // in a chain, it settles once you stop
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        move(1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        move(-1)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        const activeItem = MENU_ITEMS[cursorRef.current]
        if (activeItem) {
          cancelPending()
          apply(activeItem)
        }
        close()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menu, close, preview, cancelPending, apply, cancelAndRestore])

  // Scroll the highlighted item into view (needed with many themes and a capped menu height)
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  if (!menu) return null

  const pick = (item: MenuItem) => {
    // A click is an explicit choice: skip the debounce, and do not let a pending preview override it
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    pendingRef.current = null
    apply(item)
    close()
  }

  // Expand upwards from the bottom: only clamp horizontally, cap the height with a scroll limit
  const left = Math.min(Math.max(MARGIN, menu.left), window.innerWidth - MENU_WIDTH - MARGIN)
  const maxHeight = Math.max(200, menu.maxHeight)

  const rowOf = (item: MenuItem) => ROW_INDEX.get(itemKey(item)) ?? 0

  return (
    <>
      <div className="fixed inset-0 z-[var(--z-popover)]" onMouseDown={close} />
      <div
        ref={listRef}
        className="overlay-popover-surface fixed z-[var(--z-popover)] overflow-y-auto py-1"
        style={{
          left,
          bottom: menu.bottom,
          width: MENU_WIDTH,
          maxHeight,
        }}
      >
        <div className="px-3 py-1 text-2xs font-semibold tracking-wide text-muted">
          {t('settings.appearance.theme')}
        </div>
        <div className="px-3 pb-0.5 pt-1 text-2xs font-medium text-muted/70">
          {t('settings.appearance.mode')}
        </div>

        {APPEARANCE_MODES.map((mode) => {
          const item: MenuItem = { kind: 'mode', mode }
          const row = rowOf(item)
          return (
            <button
              key={itemKey(item)}
              type="button"
              data-active={cursor === row}
              onMouseEnter={() => {
                cursorRef.current = row
                setCursor(row)
              }}
              onClick={() => pick(item)}
              className={`flex w-full items-center gap-1.5 px-3 py-[5px] text-left text-sm text-fg ${
                cursor === row ? 'bg-hover' : 'hover:bg-hover'
              }`}
            >
              <Icon name={APPEARANCE_ICONS[mode]} size={12} className="shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{t(APPEARANCE_LABELS[mode])}</span>
              {picked === itemKey(item) ? (
                <Icon name="check" size={11} className="shrink-0 text-accent" />
              ) : appearance === mode ? (
                <span className="h-1 w-1 shrink-0 rounded-full bg-muted/60" />
              ) : null}
            </button>
          )
        })}

        {THEME_GROUPS.map((group) => {
          const side = themeGroupSide(group.group)
          const slot = side === 'dark' ? themeDark : themeLight
          return (
            <div key={group.group}>
              <div className="px-3 pb-0.5 pt-1.5 text-2xs font-medium text-muted/70">
                {t(group.titleKey)}
                {appearance === side ? <span className="ml-1 text-accent">·</span> : null}
              </div>
              {group.ids.map((id) => {
                const item: MenuItem = { kind: 'theme', id, side }
                const row = rowOf(item)
                const pickedHere = picked === itemKey(item)
                return (
                  <button
                    key={itemKey(item)}
                    type="button"
                    data-active={cursor === row}
                    onMouseEnter={() => {
                      cursorRef.current = row
                      setCursor(row)
                    }}
                    onClick={() => pick(item)}
                    className={`flex w-full items-center gap-1.5 px-3 py-[5px] text-left text-sm text-fg ${
                      cursor === row ? 'bg-hover' : 'hover:bg-hover'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{themeLabel(palettes[id], t)}</span>
                    {pickedHere ? (
                      <Icon name="check" size={11} className="shrink-0 text-accent" />
                    ) : slot === id ? (
                      // Not previewed right now, but this is the palette stored for the slot
                      <span className="h-1 w-1 shrink-0 rounded-full bg-muted/60" />
                    ) : null}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </>
  )
}