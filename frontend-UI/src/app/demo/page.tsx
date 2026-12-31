import type { Metadata } from "next";
import { DemoStart } from "@/components/DemoStart";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMetadata({
    path: "/demo/",
    title: "Try the demo · Track Toolkit",
    description: "Try every Track Toolkit tool on a sample SoundCloud library. No account, nothing to install.",
  }),
  // A doorway into the app, not a page to read, like /login/.
  robots: { index: false, follow: false },
};

export default function DemoPage() {
  return <DemoStart />;
}
