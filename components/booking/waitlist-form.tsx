"use client";

/** A full day or time: the guest leaves a name and the times they would take (lib/waitlist). */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { getBookingStrings } from "@/lib/booking-i18n";
import { ContactForm, FormIntro, type Contact, type GuestFormHouse } from "./contact-fields";
import { guestTexts } from "./guest-texts";

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/**
 * An hour before and after the time the guest wanted, as far as the day
 * goes. On a full day nothing: whoever leaves "11:00 to 20:30" there would be
 * offered lunch for a dinner.
 */
function firstWindow(times: readonly string[], wanted: string | null): [string, string] {
  if (!wanted) return ["", ""];
  const near = times.filter((time) => Math.abs(minutes(time) - minutes(wanted)) <= 60);
  return [near[0] ?? wanted, near[near.length - 1] ?? wanted];
}

export function WaitlistForm({
  house,
  date,
  partySize,
  times,
  freeTimes,
  wanted,
  contact,
  onContact,
  onBack,
}: {
  house: GuestFormHouse;
  date: string;
  partySize: number;
  /** The start times of the day that are fully booked. */
  times: readonly string[];
  /** Those with a table: a window must not reach over them. */
  freeTimes: readonly string[];
  wanted: string | null;
  contact: Contact;
  onContact: (contact: Contact) => void;
  onBack: () => void;
}) {
  const { lang } = house;
  const g = guestTexts(lang);
  const uid = useId();
  // Only the stretch of full times around the wanted one: for a free time
  // in between the guest can book.
  const before = freeTimes.filter((time) => wanted && time < wanted).pop() ?? "";
  const after = freeTimes.find((time) => !wanted || time > wanted) ?? "99:99";
  const choices = times.filter((time) => time > before && time < after);
  const [[from, to], setWindow] = useState(() => firstWindow(choices, wanted));
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <div className="space-y-6 py-4">
        <div>
          <FormIntro title={g.waitlistDoneTitle} text={g.waitlistDone(contact.email.trim())} />
        </div>
        <Button size="lg" className="w-full" onClick={onBack}>{g.done}</Button>
      </div>
    );
  }

  const select = (id: string, label: string, value: string, options: readonly string[], onChange: (time: string) => void) => (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${uid}-${id}`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
        {label}
      </label>
      <select
        id={`${uid}-${id}`}
        value={value}
        aria-invalid={checked && !value ? true : undefined}
        aria-describedby={checked && !value ? `${uid}-pick` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] bg-transparent"
      >
        {!value && <option value="">{getBookingStrings(lang).pleaseSelect}</option>}
        {options.map((time) => (
          <option key={time} value={time}>{g.uhr(time)}</option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-5">
      <FormIntro title={g.waitlistTitle} text={g.waitlistIntro} />
      <p className="text-sm font-medium text-[var(--color-on-surface)]">
        {g.day(date)}, {g.persons(partySize)}
      </p>
      <ContactForm
        house={house}
        path="waitlist"
        contact={contact}
        onContact={onContact}
        extra={() => {
          setChecked(true);
          return from && to ? { date, partySize, timeFrom: from, timeTo: to } : null;
        }}
        submitLabel={g.waitlistSend}
        onBack={onBack}
        onDone={() => setDone(true)}
      >
        <div>
          <div className="grid grid-cols-2 gap-4">
          {select("from", g.from, from, choices, (time) => setWindow([time, to && time > to ? time : to]))}
          {select("to", g.to, to, choices.filter((time) => time >= from), (time) => setWindow([from, time]))}
          </div>
          {checked && !(from && to) && (
            <p id={`${uid}-pick`} role="alert" className="mt-2 text-xs text-[var(--color-error)]">{g.waitlistPick}</p>
          )}
        </div>
      </ContactForm>
    </div>
  );
}
