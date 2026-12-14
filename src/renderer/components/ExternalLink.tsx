import type { ReactNode } from "react";
import { onExternalLinkClick } from "../../core/external-link";
import { getBridge } from "../bridge";

export function ExternalLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const bridge = getBridge();
  return (
    <a
      className={className}
      href={href}
      onClick={(event) => {
        onExternalLinkClick(event, href, (url) => {
          void bridge.openExternal(url);
        });
      }}
    >
      {children}
    </a>
  );
}
