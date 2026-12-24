/**
 * What a guest typed (name, wishes, answers), made safe to stand in a mail.
 *
 * Mail programs turn everything that looks like an address into a link by
 * themselves. Somebody could book with the e-mail address of another person
 * and call themselves "www.example.de": our mail would then carry their
 * link. A blank after the dot ends that and leaves a name like "J.R."
 * readable. Invisible characters go, they could hide the dot or turn the
 * text around.
 *
 * Applied where guest-build.ts reads the data of a mail, so no template has
 * to think of it.
 */
export function guestTyped(text: string): string {
  return text
    .replace(/\p{Cf}|[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/gu, "")
    .replace(/([.\u3002\uff0e\uff61])(?=[\p{L}\p{M}])/gu, "$1 ")
    .replace(/:(?=[/\\]{2})/g, ": ");
}

/** A copy of a row with these fields made safe. */
export function withGuestTyped<T extends object>(row: T, ...fields: (keyof T)[]): T {
  const out = { ...row };
  for (const field of fields) {
    const value = out[field];
    if (typeof value === "string") out[field] = guestTyped(value) as T[keyof T];
  }
  return out;
}
