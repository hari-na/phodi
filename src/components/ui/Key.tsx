import { cn } from "@/lib/utils";

/**
 * A keycap glyph, drawn next to the thing it acts on.
 *
 * The rule this exists to enforce: a control the player needs is shown
 * where the action is, at the moment it is available, not collected in a
 * help screen they will never open. Every input in the city has one of
 * these sitting beside it.
 */
export function Key({
  children,
  tone = "default",
  className,
}: {
  children: React.ReactNode;
  tone?: "default" | "accent";
  className?: string;
}) {
  return (
    <kbd
      className={cn(
        "inline-flex min-w-[1.6rem] items-center justify-center rounded-[2px] border-b-2 px-1.5 py-0.5",
        "font-sans text-[10px] font-semibold uppercase leading-none tracking-[0.08em]",
        tone === "accent"
          ? "border-accent-deep bg-accent text-ink"
          : "border-cream/30 bg-cream/10 text-cream",
        className
      )}
    >
      {children}
    </kbd>
  );
}

/**
 * The blinking marker that says "there is more, press to go on".
 *
 * Borrowed wholesale from twenty-five years of RPG dialogue boxes,
 * because it is the one cue players already know how to read.
 */
export function AdvanceCaret({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("caret-bob text-accent", className)}
      style={{ lineHeight: 1 }}
    >
      &#9660;
    </span>
  );
}
