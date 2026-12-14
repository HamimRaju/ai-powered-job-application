import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-lg border border-light-outline-variant bg-light-surface-container-lowest " +
          "p-xl shadow-sm dark:border-dark-outline-variant " +
          "dark:bg-dark-surface-container-lowest",
        className,
      )}
      {...props}
    />
  );
}

export function CardTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn(
        "font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface",
        className,
      )}
      {...props}
    />
  );
}

export function CardDescription({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn(
        "font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant",
        className,
      )}
      {...props}
    />
  );
}
