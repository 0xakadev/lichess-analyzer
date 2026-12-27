import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-lg border border-input bg-panel dark:bg-[#2c2c2c] px-3.5 py-1 text-[13px] text-foreground placeholder:text-muted-foreground shadow-none transition-[color,box-shadow,border-color] outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[2px] disabled:pointer-events-none disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export { Input };
