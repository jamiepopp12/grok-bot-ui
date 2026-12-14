import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  footer,
  onSave,
  ...props
}: ComponentProps<typeof DialogPrimitive.Content> & { footer?: ReactNode; onSave?: () => void }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm [transform:translateZ(0)]" />
      <DialogPrimitive.Content
        className={cn(
          "glass fixed top-1/2 left-1/2 z-[90] flex max-h-[calc(100dvh-1.5rem)] w-[min(560px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-3xl [transform:translate3d(-50%,-50%,0)]",
          className,
        )}
        {...props}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            onSave?.();
          }
          props.onKeyDown?.(event);
        }}
      >
        <div data-testid="dialog-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-6 pr-12">
          {children}
        </div>
        {footer ? (
          <div data-testid="dialog-footer" className="shrink-0 border-t border-[color:color-mix(in_srgb,var(--accent)_28%,transparent)] bg-black/25 px-6 py-4">
            {footer}
          </div>
        ) : null}
        <DialogPrimitive.Close className="absolute top-4 right-4 rounded-full p-2 text-white/60 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={cn("font-display text-2xl text-[#f4f1ea]", className)} {...props} />;
}

export function DialogDescription({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={cn("mt-1 text-sm text-white/60", className)} {...props} />;
}
