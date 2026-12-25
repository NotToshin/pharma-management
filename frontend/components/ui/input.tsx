import * as React from "react"
import { cn } from "cn"

function Input({ className, type, value, ...props }: React.ComponentProps<"input">) {
  const numeric = type === "number" || props.inputMode === "decimal" || props.inputMode === "numeric"
  const [typedZero, setTypedZero] = React.useState(false)
  const zero = (v: unknown) => typeof v === "number" ? v === 0 : typeof v === "string" && /^0(?:\.0*)?$/.test(v)
  const normalizedValue =
    type === "file"
      ? value
      : value !== undefined
        ? (value ?? "")
        : props.onChange
          ? ""
          : undefined

  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
      value={numeric && !typedZero && zero(normalizedValue) ? "" : normalizedValue}
      defaultValue={numeric && zero(props.defaultValue) ? undefined : props.defaultValue}
      placeholder={numeric && zero(props.placeholder) ? "" : props.placeholder}
      onChange={props.onChange && ((event) => {
        if (numeric) setTypedZero(zero(event.currentTarget.value))
        props.onChange?.(event)
      })}
      onBlur={(event) => {
        if (numeric) setTypedZero(false)
        props.onBlur?.(event)
      }}
    />
  )
}

export { Input }
