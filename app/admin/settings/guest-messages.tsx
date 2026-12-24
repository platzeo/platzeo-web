"use client";

import { GuestTextsForm } from "./guest-texts-form";
import { ReviewsForm } from "./reviews-form";

/** Settings tab "Nachrichten an Gäste". */
export function GuestMessages() {
  return (
    <div className="space-y-12">
      <GuestTextsForm />
      <ReviewsForm />
    </div>
  );
}
