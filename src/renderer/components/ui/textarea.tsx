import type { TextareaHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        "flex min-h-12 w-full resize-none rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-base text-[#f4f1ea] outline-none transition placeholder:text-white/30 focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/30",
        className,
      )}
      {...props}
    />
  );
}
