import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13px] font-medium transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[2px] cursor-pointer",
  {
    variants: {
      variant: {
        default: "cited-blue-pill bg-primary text-primary-foreground",
        brand: "bg-brand cited-cta-pill font-medium",
        destructive: "bg-destructive text-white shadow-none hover:bg-destructive/90 dark:bg-destructive/80",
        outline:
          "border border-border bg-card dark:bg-[#303030] text-foreground hover:bg-accent dark:hover:bg-[#3a3a3a] shadow-none",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-accent shadow-none",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-white/[0.08]",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-3.5 text-[13px]",
        sm: "h-8 rounded-lg px-3 text-xs",
        xs: "h-7 rounded-md px-2.5 text-[11px]",
        lg: "h-10 rounded-lg px-4.5 text-sm",
        icon: "size-8 rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
