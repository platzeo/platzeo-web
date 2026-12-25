import { expect, it } from "vitest";
import { z } from "zod";
import { EMAIL_PATTERN } from "@/lib/guest-email";

it("the booking page takes the addresses the server takes", () => {
  expect(EMAIL_PATTERN.source).toBe(z.regexes.email.source);
});
