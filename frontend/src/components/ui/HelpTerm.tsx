import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A term with a hover (and keyboard-focus) explanation — dotted underline, help cursor, and a small
 * popover with the text. For jargon a reader cannot be expected to know ("p95", "dropped").
 *
 * The popover is `position: fixed`, placed from the term's own rectangle when it opens, so it is
 * never clipped by the scrolling, resizable panes it usually sits in (a native `title` would not
 * be clipped either, but appears only after a long delay and cannot be styled or wrapped). It is
 * portalled to `<body>` — out from under any transformed ancestor, and out of the term's own text —
 * and stays in the DOM while hidden so `aria-describedby` always resolves.
 */
export function HelpTerm({
  children,
  help,
  className = "",
  underline = true,
  focusable = true,
}: {
  children: ReactNode;
  help: ReactNode;
  className?: string;
  /** The dotted underline marking jargon in running text. Off for something already styled as a
   *  badge, which reads as "hover me" on its own. */
  underline?: boolean;
  /** Off inside an interactive parent (e.g. a catalogue card's `<button>`), where a second tab stop
   *  would be invalid nesting; the popover then opens on hover only, and the parent should carry
   *  the same explanation for keyboard and screen-reader users. */
  focusable?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const open = () => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 256;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setPosition({ left, top: rect.bottom + 4 });
  };
  const close = () => setPosition(null);

  return (
    <>
      <span
        ref={ref}
        tabIndex={focusable ? 0 : undefined}
        aria-describedby={id}
        onPointerEnter={open}
        onPointerLeave={close}
        onFocus={open}
        onBlur={close}
        className={`cursor-help ${underline ? "underline decoration-dotted decoration-ink-muted underline-offset-2" : ""} outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-accent ${className}`}
      >
        {children}
      </span>
      {createPortal(
        <span
          id={id}
          role="tooltip"
          hidden={position === null}
          style={position ?? undefined}
          className="pointer-events-none fixed z-50 block w-64 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-left text-[11.5px] leading-snug font-normal tracking-normal text-ink normal-case shadow-lg"
        >
          {help}
        </span>,
        document.body,
      )}
    </>
  );
}
