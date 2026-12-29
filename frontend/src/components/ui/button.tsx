import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-[13px] font-medium leading-none transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-[160ms] ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[2px] cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground border border-[oklch(0.70_0.16_82/45%)] shadow-[0_1px_2px_rgb(0_0_0/0.06)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[oklch(0.81_0.195_90)] [@media(hover:hover)_and_(pointer:fine)]:hover:border-[oklch(0.68_0.16_82/60%)] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[oklch(0.84_0.185_88)] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:border-[oklch(0.76_0.17_85/60%)]",
        brand:
          "bg-brand text-primary-foreground font-semibold border border-[oklch(0.70_0.16_82/45%)] shadow-[0_1px_2px_rgb(0_0_0/0.06)] dark:shadow-[0_1px_2px_rgb(0_0_0/0.14)] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[oklch(0.81_0.195_90)] [@media(hover:hover)_and_(pointer:fine)]:hover:border-[oklch(0.68_0.16_82/60%)] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[oklch(0.84_0.185_88)] dark:[@media(hover:hover)_and_(pointer:fine)]:hover:border-[oklch(0.76_0.17_85/60%)]",
        destructive: "bg-destructive text-white shadow-none hover:bg-destructive/90 dark:bg-destructive/80",
        outline:
          "border border-border bg-card dark:bg-[#303030] text-foreground hover:bg-accent dark:hover:bg-[#3a3a3a] shadow-none",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-accent shadow-none",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-white/[0.08]",
        link: "text-foreground underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3 text-[13px]",
        sm: "h-8 rounded-lg gap-1.5 px-3 has-[>svg]:px-2.5 text-xs",
        xs: "h-7 rounded-md gap-1.5 px-2.5 has-[>svg]:px-2 text-[11px]",
        lg: "h-10 rounded-lg px-5 has-[>svg]:px-4 text-sm",
        icon: "size-9 rounded-lg p-0",
        "icon-sm": "size-8 rounded-lg p-0",
        "icon-xs": "size-7 rounded-md p-0",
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
