import type { TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "w-full rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-md " +
          "font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant " +
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary " +
          "dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest " +
          "dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant " +
          "dark:focus-visible:ring-dark-primary",
        className,
      )}
      {...props}
    />
  );
}
