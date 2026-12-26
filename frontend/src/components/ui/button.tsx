import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-medium transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-3.5 shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] cursor-pointer",
  {
    variants: {
      variant: {
        default: "cited-blue-pill bg-primary text-primary-foreground",
        brand: "bg-brand cited-cta-pill text-[#fafafa] font-medium",
        destructive: "bg-destructive text-white shadow-xs hover:bg-destructive/90 dark:bg-destructive/80",
        outline:
          "border border-border bg-panel dark:bg-[#1f1f1f] text-foreground hover:bg-accent dark:hover:bg-[#262626] shadow-[inset_0_1px_0_rgb(255_255_255/0.7)] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]",
        secondary:
          "bg-panel dark:bg-[#1f1f1f] text-foreground hover:bg-accent dark:hover:bg-[#262626]",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-white/[0.06]",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-8 px-3.5 py-1.5",
        sm: "h-7 rounded-full px-3 text-[11px]",
        xs: "h-6 rounded-full px-2.5 text-[10px]",
        lg: "h-9 rounded-full px-5 text-sm",
        icon: "size-8",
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
