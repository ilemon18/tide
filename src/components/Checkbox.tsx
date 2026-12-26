import { Icon } from './Icon'

/** Shared compact checkbox for Git rows, dialogs and toolbars. Uses the current theme accent. */
export function Checkbox({ checked, label, disabled = false, showTip = false, onChange }: {
  checked: boolean; label: string; disabled?: boolean; showTip?: boolean; onChange: (checked: boolean) => void
}) {
  return <span className="relative flex h-[14px] w-[14px] shrink-0 items-center justify-center"
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    <input type="checkbox" checked={checked} aria-checked={checked} aria-label={label} data-tip={showTip ? label : undefined} disabled={disabled}
      onChange={event => { if (!disabled) onChange(event.target.checked) }}
      className="absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-inline border border-line bg-bg outline-none checked:border-accent checked:bg-accent focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40" />
    {checked ? <Icon name="check" size={10} className="pointer-events-none relative text-accent-fg" /> : null}
  </span>
}
