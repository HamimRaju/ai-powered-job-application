import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={cn(
        "h-10 w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest " +
          "px-md font-body text-body-md text-light-on-surface " +
          "placeholder:text-light-on-surface-variant " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary " +
          "disabled:opacity-50 dark:border-dark-outline-variant " +
          "dark:bg-dark-surface-container-lowest dark:text-dark-on-surface " +
          "dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary",
        className,
      )}
      {...props}
    />
  );
}
