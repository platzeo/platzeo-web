"use client";

import { createContext, useContext } from "react";
import { PLAY_LINK_TEXT } from "@/lib/staff-app-store";

/**
 * The staff app's Google Play listing for the admin's staff app page
 * (MF-09). The server layout reads the setting at request time and hands
 * it down; null while there is no listing, and then nothing is shown.
 */
const PlayUrlContext = createContext<string | null>(null);

export function StaffAppStoreProvider({ url, children }: { url: string | null; children: React.ReactNode }) {
  return <PlayUrlContext.Provider value={url}>{children}</PlayUrlContext.Provider>;
}

/** One sentence with the link to the listing, or nothing while there is none. */
export function StaffAppStoreNote({ className }: { className?: string }) {
  const url = useContext(PlayUrlContext);
  if (!url) return null;
  return (
    <p className={className}>
      Die App gibt es für Handys und Tablets mit Android. Installieren Sie sie auf dem Gerät aus Google Play:{" "}
      <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-[var(--color-primary)] underline underline-offset-2">
        {PLAY_LINK_TEXT}
      </a>
      .
    </p>
  );
}
