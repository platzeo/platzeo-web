/**
 * Tells the first-steps guide that something it shows may have changed, so
 * it ticks a step the moment it is done instead of on the next page load.
 * Fired in this tab (a window event) and in every other tab of the same
 * browser (a broadcast channel): the address is often confirmed in the tab
 * the mail opened. Client-only and free of server imports.
 */
export const SETUP_CHANGED_EVENT = "platzeo:setup-changed";
const CHANNEL = "platzeo-setup";

/** API paths whose writes can tick a step or one of the hints below them. */
const SETUP_PATHS = /^\/api\/admin\/(shifts|tables|areas|restaurant|setup)(\/|\?|$)/;

export function notifySetupChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SETUP_CHANGED_EVENT));
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage("changed");
    channel.close();
  } catch {
    // Without BroadcastChannel the other tabs catch up on focus.
  }
}

/** Called by the API client after every successful write. */
export function notifyIfSetupWrite(url: string, method: string | undefined): void {
  if (!method || method.toUpperCase() === "GET") return;
  if (SETUP_PATHS.test(url)) notifySetupChanged();
}

/** Runs `onChange` whenever a step may have changed; returns the cleanup. */
export function onSetupChanged(onChange: () => void): () => void {
  window.addEventListener(SETUP_CHANGED_EVENT, onChange);
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = onChange;
  } catch {
    channel = null;
  }
  return () => {
    window.removeEventListener(SETUP_CHANGED_EVENT, onChange);
    channel?.close();
  };
}
