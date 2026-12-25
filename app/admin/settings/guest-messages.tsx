"use client";

import { GuestTextsForm } from "./guest-texts-form";
import type { AdminRestaurant } from "@/lib/api-types";
import { ReminderForm } from "./reminder-form";
import { ReviewsForm } from "./reviews-form";
import { SmsForm } from "./sms-form";

/** Settings tab "Nachrichten an Gäste". */
export function GuestMessages({ restaurant, onSaved }: { restaurant: AdminRestaurant; onSaved: (updated: AdminRestaurant) => void }) {
  return (
    <div className="space-y-12">
      <GuestTextsForm />
      <ReminderForm restaurant={restaurant} onSaved={onSaved} />
      <ReviewsForm />
      <SmsForm />
    </div>
  );
}
