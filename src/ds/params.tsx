import type { ReactNode } from "react";
import "./params.css";

/** `row` keeps a few short chips on one line (the Create panel: size, length, sound); their words say it, so the glyphs step aside. */
export function Params({ children, row }: { children: ReactNode; row?: boolean }) {
  return <div className="ds-params" data-row={row || undefined}>{children}</div>;
}
