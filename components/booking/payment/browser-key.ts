/**
 * A random value of this tab, sent with a booking that has to be paid: when
 * the answer gets lost and the guest presses again, the server recognises the
 * browser and goes on with the same payment. A new one after each finished
 * booking.
 */
const nameOf = (slug: string) => `platzeo:bk_key:${slug}`;
let withoutStorage: string | null = null;

export function browserKey(slug: string): string {
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    const existing = window.sessionStorage.getItem(nameOf(slug));
    if (existing) return existing;
    const next = fresh();
    window.sessionStorage.setItem(nameOf(slug), next);
    return next;
  } catch {
    return (withoutStorage ??= fresh());
  }
}

export function forgetBrowserKey(slug: string) {
  withoutStorage = null;
  try {
    window.sessionStorage.removeItem(nameOf(slug));
  } catch {
    // Nothing was kept.
  }
}
