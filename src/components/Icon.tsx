// Geometry is owned by assets/icons/ui and generated into uiIcons.generated.ts.
import type { SVGProps } from 'react'
import { UI_ICONS, type IconName } from '../assets/uiIcons.generated'

export type { IconName }

type Props = SVGProps<SVGSVGElement> & {
  name: IconName
  size?: number
  strokeWidth?: number
}

export function Icon({ name, size = 16, strokeWidth = 1.6, ...rest }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
      dangerouslySetInnerHTML={{ __html: UI_ICONS[name] }}
    />
  )
}
