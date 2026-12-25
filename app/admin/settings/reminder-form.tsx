"use client";

import { useState } from "react";
import { useAccess } from "@/components/access-provider";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { AdminRestaurant } from "@/lib/api-types";
import { REMINDER_SEND_AT, type ReminderSendAt } from "@/lib/reminder-time";
import { SaveRow, readableError } from "./save-helpers";

/** When guests are reminded of their visit. */
export function ReminderForm({ restaurant, onSaved }: { restaurant: AdminRestaurant; onSaved: (updated: AdminRestaurant) => void }) {
  const canEdit = useAccess().can("settings.profile");
  const save = useAsyncAction();
  const [sendAt, setSendAt] = useState<ReminderSendAt>(restaurant.reminderSendAt);
  const dirty = sendAt !== restaurant.reminderSendAt;

  const submit = () =>
    save.run(async () => {
      try {
        onSaved(await api.admin.updateRestaurant({ reminderSendAt: sendAt }));
      } catch (err) {
        throw new Error(readableError(err, "Der Zeitpunkt konnte nicht gespeichert werden."));
      }
    }, "reminder");

  return (
    <section className="max-w-lg space-y-5">
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)]">Erinnerung an den Besuch</h3>
      <Select
        label="Zeitpunkt"
        value={sendAt}
        disabled={!canEdit}
        options={Object.entries(REMINDER_SEND_AT).map(([value, label]) => ({ value, label }))}
        onChange={(e) => setSendAt(e.target.value as ReminderSendAt)}
      />
      {(dirty || save.success || save.error) && (
        <SaveRow saved={save.success === "reminder"} saving={save.pending} disabled={!canEdit || !dirty} error={save.error} onSave={() => void submit()} />
      )}
    </section>
  );
}
