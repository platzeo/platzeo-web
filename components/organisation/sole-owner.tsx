"use client";

import { createContext, useContext } from "react";

/**
 * True when the signed-in person owns the one restaurant of their
 * organisation by membership (lib/organisation/ownership.ts). The admin
 * layout looks it up on the server; the sidebar and the role line read it.
 * Outside the admin it is false.
 */
const SoleOwnerContext = createContext(false);

export function SoleOwnerProvider({ value, children }: { value: boolean; children: React.ReactNode }) {
  return <SoleOwnerContext.Provider value={value}>{children}</SoleOwnerContext.Provider>;
}

export function useSoleOwner(): boolean {
  return useContext(SoleOwnerContext);
}
