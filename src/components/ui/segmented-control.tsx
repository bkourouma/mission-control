"use client"

import * as React from "react"
import { Radio } from "@base-ui/react/radio"
import { RadioGroup } from "@base-ui/react/radio-group"

import { ScrollRow } from "@/components/ui/scroll-row"
import { cn } from "@/lib/utils"

type SegmentedOption<T extends string> = {
  value: T
  label: React.ReactNode
  icon?: React.ReactNode
  /** Nom accessible quand le libellé est court ou absent. */
  ariaLabel?: string
  disabled?: boolean
}

const sizeClasses = {
  sm: "min-h-7 px-2.5 text-[0.8rem]",
  md: "min-h-8 px-3 text-sm",
  lg: "min-h-10 px-4 text-sm",
} as const

function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  label,
  size = "md",
  fullWidth = false,
  disabled = false,
  className,
}: {
  options: readonly SegmentedOption<T>[]
  value: T
  onValueChange: (value: T) => void
  /** Nom accessible du groupe. */
  label: string
  size?: keyof typeof sizeClasses
  /** Les segments se partagent toute la largeur. */
  fullWidth?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <ScrollRow
      data-slot="segmented-control"
      className={cn(fullWidth && "w-full", className)}
    >
      <RadioGroup
        aria-label={label}
        value={value}
        onValueChange={(next) => onValueChange(next as T)}
        disabled={disabled}
        className={cn(
          "inline-flex min-w-max gap-0.5 rounded-lg border bg-surface-sunken p-0.5",
          fullWidth && "flex w-full"
        )}
      >
        {options.map((option) => (
          <Radio.Root
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            aria-label={option.ariaLabel}
            className={cn(
              "inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-transparent font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 ease-out select-none hover:text-foreground data-checked:border-border-strong data-checked:bg-surface-raised data-checked:text-foreground data-checked:shadow-xs data-disabled:pointer-events-none data-disabled:opacity-50 motion-reduce:transition-none [&_svg]:size-4 [&_svg]:shrink-0",
              sizeClasses[size],
              fullWidth && "flex-1"
            )}
          >
            {option.icon && <span aria-hidden>{option.icon}</span>}
            {option.label}
          </Radio.Root>
        ))}
      </RadioGroup>
    </ScrollRow>
  )
}

export { SegmentedControl, type SegmentedOption }
