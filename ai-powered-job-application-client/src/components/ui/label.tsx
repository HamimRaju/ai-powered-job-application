import type { LabelHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Label({
  className,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "font-label text-label-lg text-light-on-surface dark:text-dark-on-surface",
        className,
      )}
      {...props}
    />
  );
}
