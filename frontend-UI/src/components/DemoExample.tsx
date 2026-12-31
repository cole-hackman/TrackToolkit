"use client";

import { Button } from "@/components/ui";
import { useAuth } from "@/contexts/AuthContext";

/**
 * For a tool that starts from something pasted: in the demo, a button that
 * fills in a sample. Renders nothing outside the demo.
 */
export function DemoExample({ label, onUse }: { label: string; onUse: () => void }) {
  const { demo } = useAuth();
  if (!demo) return null;
  return (
    <Button variant="outline" size="sm" onClick={onUse} className="mt-3">
      {label}
    </Button>
  );
}
