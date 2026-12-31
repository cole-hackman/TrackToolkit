import Link from "next/link";
import { demoHref } from "@/lib/demo/mode";
import { cn } from "@/lib/utils";

/**
 * "Try the demo", beside a Connect button: the app on a sample library, with
 * no account. Opens at `tool` (a `NAV` href) when given. The secondary
 * button's look, as a link.
 */
export function DemoLink({ tool, className }: { tool?: string; className?: string }) {
  return (
    <Link
      href={demoHref(tool)}
      className={cn(
        "inline-flex h-12 items-center justify-center whitespace-nowrap rounded-lg border border-border/70 bg-secondary px-6 text-base font-semibold text-secondary-foreground shadow-sm transition-all",
        "hover:border-primary/40 hover:bg-secondary/80 active:scale-[0.98]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/80 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
    >
      Try the demo
    </Link>
  );
}
