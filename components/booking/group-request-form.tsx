"use client";

/** A party above the online maximum asks the restaurant with a message. */
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { getBookingStrings } from "@/lib/booking-i18n";
import { ContactForm, FormIntro, type Contact, type GuestFormHouse } from "./contact-fields";
import { guestTexts } from "./guest-texts";
import { MonthCalendar, PartySizePicker, TimeSlotPicker } from "./pickers";
import { useBookingDays } from "./use-booking-days";

export function GroupRequestForm({
  house,
  min,
  max,
  maxAdvanceDays,
  contact,
  onContact,
  onBack,
}: {
  house: GuestFormHouse;
  min: number;
  max: number;
  maxAdvanceDays: number | null;
  contact: Contact;
  onContact: (contact: Contact) => void;
  onBack: () => void;
}) {
  const { slug, lang } = house;
  const t = getBookingStrings(lang);
  const g = guestTexts(lang);
  const uid = useId();
  const [partySize, setPartySize] = useState(min);
  const [date, setDate] = useState("");
  const [chosen, setTime] = useState("");
  const [message, setMessage] = useState("");
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState<"sent" | "verify" | null>(null);
  const days = useBookingDays({ slug, lang, partySize, date, maxAdvanceDays, group: true });
  // A larger group stays longer: the last times of the day may go.
  const time = days.times?.some((s) => s.time === chosen) ? chosen : "";

  if (sent) {
    const email = contact.email.trim();
    return (
      <div className="space-y-6 py-4">
        <div role="status">
          <FormIntro title={g.groupDoneTitle} text={sent === "verify" ? g.groupVerify(email) : g.groupDone(email)} />
        </div>
        <Button size="lg" className="w-full" onClick={onBack}>{g.done}</Button>
      </div>
    );
  }

  const label = "text-sm font-medium text-[var(--color-on-surface-variant)] mb-3";
  return (
    <div className="space-y-5">
      <FormIntro title={g.groupTitle} text={g.groupIntro} />
      <ContactForm<{ verificationRequired?: boolean }>
        house={house}
        path="group-request"
        contact={contact}
        onContact={onContact}
        extra={() => {
          setChecked(true);
          return date && time ? { partySize, date, time, message: message.trim() || undefined } : null;
        }}
        submitLabel={g.groupSend}
        onBack={onBack}
        onDone={(answer) => setSent(answer.verificationRequired ? "verify" : "sent")}
      >
        <div>
          <p id={`${uid}-persons`} className={label}>{t.persons}</p>
          <PartySizePicker
            labelledBy={`${uid}-persons`}
            variant="stepper"
            value={partySize}
            min={min}
            max={max}
            onChange={setPartySize}
            t={t}
          />
        </div>
        <div aria-busy={days.busy}>
          <p className={label}>{t.date}</p>
          <MonthCalendar {...days.calendar} fullSelectable value={date} onSelect={setDate} lang={lang} />
          {days.error && <p role="alert" className="mt-3 text-sm text-[var(--color-error)]">{days.error}</p>}
        </div>
        {date && days.times && days.times.length > 0 && (
          <div>
            <p id={`${uid}-time`} className={label}>{t.time}</p>
            <TimeSlotPicker labelledBy={`${uid}-time`} variant="buttons" slots={days.times} value={time} onChange={setTime} t={t} lang={lang} />
          </div>
        )}
        {checked && !(date && time) && (
          <p role="alert" className="text-xs text-[var(--color-error)]">{g.pickTime}</p>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${uid}-message`} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
            {g.message}
          </label>
          <textarea
            id={`${uid}-message`}
            rows={3}
            maxLength={1000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={g.messagePlaceholder}
            className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
          />
        </div>
      </ContactForm>
    </div>
  );
}
