import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site-header";
import { getActor } from "@/server/auth";

export const metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function MyBookingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="shell mx-auto flex min-h-svh flex-col">
      <SiteHeader signedIn={Boolean(await getActor())} />
      <main className="flex-1 pb-16">{children}</main>
    </div>
  );
}
