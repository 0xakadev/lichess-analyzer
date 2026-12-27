import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-full border px-2.5 py-0.5 text-xs font-medium leading-tight whitespace-nowrap shrink-0 gap-1.5 transition-colors [&>svg]:size-3 [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        brand: "border-primary/40 bg-primary/15 text-amber-900 dark:text-amber-200",
        secondary: "border-border bg-panel text-secondary-foreground",
        outline: "border-border text-foreground bg-transparent",
        destructive: "border-[#f4525f]/25 bg-[#f4525f]/12 text-red-700 dark:text-red-400",
        success: "border-[#22a447]/25 bg-[#22a447]/10 text-emerald-700 dark:text-emerald-400",
        warning: "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-400",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  }
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
