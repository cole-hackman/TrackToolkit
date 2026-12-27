"use client";

import { cn } from "@/lib/utils";

export interface FilterChip<V extends string> {
  value: V;
  label: string;
  count: number;
}

interface FilterChipsProps<V extends string> {
  /** Accessible name of the group. */
  label: string;
  value: V;
  options: readonly FilterChip<V>[];
  onChange: (value: V) => void;
  className?: string;
}

/**
 * Pick-one filters above a list, each with how many items it holds. For more
 * options than a `SegmentedControl` fits: the chips wrap instead of sharing
 * one row. 44px tall on a phone, 36px from `sm`.
 */
export function FilterChips<V extends string>({ label, value, options, onChange, className }: FilterChipsProps<V>) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((option) => {
        const pressed = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={pressed}
            onClick={() => onChange(option.value)}
            className={cn(
              "min-h-11 rounded-lg border px-3 text-sm font-medium transition-colors sm:min-h-9",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              pressed
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
          >
            {option.label} ({option.count.toLocaleString()})
          </button>
        );
      })}
    </div>
  );
}
