"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { LoadingSpinner } from "@/components/ui";
import { startDemo } from "@/lib/demo/mode";
import { loginNextPath } from "@/lib/login-next";
import { NAV_LINKS } from "@/lib/nav";

/** `/demo/`: turns the demo on and opens the dashboard, or the tool in `?next=`. */
export function DemoStart() {
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!startDemo()) {
      setBlocked(true);
      return;
    }
    const next = loginNextPath(window.location.search, NAV_LINKS.map((link) => link.href));
    // A full load, not the router: it drops a signed-in session's data from memory.
    window.location.replace(next ?? "/dashboard/");
  }, []);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-5 text-center text-foreground focus:outline-none"
    >
      {blocked ? (
        <>
          <h1 className="font-display text-2xl font-semibold">The demo can&apos;t start here</h1>
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
            It keeps the sample library in this tab&apos;s storage, and your browser is blocking that. Allow
            storage for this site, or open the page in another browser.
          </p>
          <Link href="/" className="text-sm font-medium text-foreground underline underline-offset-2 hover:text-primary-text">
            Back to the home page
          </Link>
        </>
      ) : (
        <>
          <LoadingSpinner size="lg" />
          <h1 className="text-sm font-medium text-muted-foreground">Opening the demo</h1>
        </>
      )}
    </main>
  );
}
