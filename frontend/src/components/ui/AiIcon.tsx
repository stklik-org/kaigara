/**
 * Two four-point stars — the conventional "AI action" glyph, and the app's **one** icon for
 * anything AI-related: Compose's "edit with AI" button, the AI provider buttons, and whatever comes
 * next. Use this rather than drawing a new glyph, so AI affordances stay recognisable as one family.
 *
 * Sized by `className` (default `h-4 w-4`); colour follows `currentColor`.
 */
export function AiIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M11.5 2.5 13 6.7 17.2 8.2 13 9.7 11.5 13.9 10 9.7 5.8 8.2 10 6.7 11.5 2.5Z" />
      <path d="M5.5 12.5 6.2 14.6 8.3 15.3 6.2 16 5.5 18.1 4.8 16 2.7 15.3 4.8 14.6 5.5 12.5Z" />
    </svg>
  );
}
