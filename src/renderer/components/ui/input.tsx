import type { InputHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "flex h-12 w-full rounded-2xl border border-white/10 bg-black/30 px-4 text-base text-[#f4f1ea] outline-none transition placeholder:text-white/30 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/30",
        className,
      )}
      {...props}
    />
  );
}
