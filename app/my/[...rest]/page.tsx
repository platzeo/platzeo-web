import { notFound } from "next/navigation";

/**
 * Every address below /my that is no page of the account. Without this
 * route such an address got the site's own "not found" page, outside the
 * account's frame and always in German; now it gets app/my/not-found.tsx.
 */
export default function MyUnknownPage() {
  notFound();
}
