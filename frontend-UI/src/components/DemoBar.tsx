"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { RotateCcw, X } from "lucide-react";
import { Button, IconButton, useAnnounce } from "@/components/ui";
import posthog from "@/lib/analytics";
import { DEMO_NOTICE_EVENT, claimDemoStart, leaveDemo, resetDemo, stopDemoLink } from "@/lib/demo/mode";
import { recordDemo, recordDemoTool } from "@/lib/demo/usage";
import { loginNextPath } from "@/lib/login-next";
import { NAV_LINKS } from "@/lib/nav";

/**
 * The strip over every page of the demo: says what this is, and holds the way
 * to a real account, back to the untouched library, and out.
 *
 * It also stops clicks on the demo's made-up links, which would open an
 * account or a download gate that does not exist, and says so here.
 */
export function DemoBar() {
  const pathname = usePathname();
  const announce = useAnnounce();
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!claimDemoStart()) return;
    posthog.capture("demo_started", { page: window.location.pathname });
    recordDemo("open");
  }, []);

  useEffect(() => {
    setNotice(null);
    recordDemoTool("tool-open");
  }, [pathname]);

  useEffect(() => {
    const onNotice = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      setNotice(message);
      announce(message);
    };
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement && link.origin !== window.location.origin && stopDemoLink(link.href)) {
        event.preventDefault();
      }
    };
    window.addEventListener(DEMO_NOTICE_EVENT, onNotice);
    // Capture: some rows stop the click before it reaches the document.
    // `auxclick` is the middle button, which opens a tab without a `click`.
    document.addEventListener("click", onClick, true);
    document.addEventListener("auxclick", onClick, true);
    return () => {
      window.removeEventListener(DEMO_NOTICE_EVENT, onNotice);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("auxclick", onClick, true);
    };
  }, [announce]);

  const connect = () => {
    posthog.capture("demo_connect_clicked", { page: pathname ?? "" });
    recordDemo("connect");
    const query = `?next=${encodeURIComponent(pathname ?? "")}`;
    // Only a tool is worth coming back to after signing in.
    leaveDemo(loginNextPath(query, NAV_LINKS.map((link) => link.href)) ? `/login/${query}` : "/login/");
  };

  return (
    <section
      aria-label="Demo"
      className="sticky top-12 z-30 border-b border-border bg-card lg:static"
    >
      <div className="flex items-center gap-2 px-4 py-1.5 sm:gap-3 sm:px-6">
        <p className="min-w-0 flex-1 text-xs leading-snug text-muted-foreground sm:text-sm">
          <span className="block font-semibold text-foreground sm:mr-2 sm:inline">Demo library</span>
          <span className="sm:hidden">Real songs, sample stats</span>
          <span className="hidden sm:inline">
            Real songs with sample stats and links. Nothing you do here reaches a SoundCloud account.
          </span>
        </p>
        <Button size="sm" nowrap onClick={connect} aria-label="Connect with SoundCloud" className="touch-44 shrink-0">
          <span className="sm:hidden">Connect</span>
          <span className="hidden sm:inline">Connect with SoundCloud</span>
        </Button>
        <span className="flex shrink-0 items-center">
          <IconButton label="Reset the demo" size="sm" onClick={resetDemo}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </IconButton>
          <IconButton label="Exit the demo" size="sm" onClick={() => leaveDemo("/")}>
            <X className="h-4 w-4" aria-hidden="true" />
          </IconButton>
        </span>
      </div>
      {notice && (
        <div className="flex items-center gap-2 border-t border-border/60 px-4 py-1.5 text-sm text-foreground sm:px-6">
          <p className="min-w-0 flex-1">{notice}</p>
          <Button size="sm" variant="ghost" nowrap onClick={() => setNotice(null)} className="touch-44 shrink-0">
            Got it
          </Button>
        </div>
      )}
    </section>
  );
}
