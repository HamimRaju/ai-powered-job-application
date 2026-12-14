import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** Minimal shadcn/ui-style button using the approved Stitch design tokens. */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-sm rounded-md font-label text-label-lg " +
    "transition-colors duration-state-change focus-visible:outline-none " +
    "focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary " +
    "disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        primary:
          "bg-light-primary text-light-on-primary hover:opacity-90 " +
          "dark:bg-dark-primary dark:text-dark-on-primary",
        secondary:
          "bg-light-secondary-container text-light-on-secondary-container " +
          "hover:bg-light-surface-container-high dark:bg-dark-secondary-container " +
          "dark:text-dark-on-secondary-container",
        outline:
          "border border-light-outline-variant bg-light-surface-container-lowest " +
          "text-light-on-surface hover:bg-light-surface-container-low " +
          "dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest " +
          "dark:text-dark-on-surface dark:hover:bg-dark-surface-container-low",
        ghost:
          "text-light-on-surface-variant hover:bg-light-surface-container " +
          "dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container",
      },
      size: {
        sm: "h-8 px-md",
        md: "h-10 px-lg",
        lg: "h-12 px-xl",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: VariantProps<typeof buttonVariants>["variant"];
  size?: VariantProps<typeof buttonVariants>["size"];
  asChild?: boolean;
};

export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
