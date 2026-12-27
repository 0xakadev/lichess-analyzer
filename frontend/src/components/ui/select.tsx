import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

function Select({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className="relative inline-flex items-center">
      <select
        data-slot="select"
        className={cn(
          "appearance-none h-9 rounded-lg border border-input bg-panel dark:bg-[#2c2c2c] px-3 pr-8 text-[13px] text-foreground shadow-none transition-[color,box-shadow,border-color] outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[2px] disabled:pointer-events-none disabled:opacity-50 cursor-pointer [&_option]:bg-card [&_option]:text-foreground",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 size-3.5 text-muted-foreground" />
    </div>
  );
}

export { Select };
