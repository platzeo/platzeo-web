"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Check, Users, Clock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { generateTimeSlots, cn } from "@/lib/utils";
import { mockRestaurant } from "@/lib/mock-data";

type Step = "datetime" | "guest" | "confirm";

interface BookingState {
  date: string;
  time: string;
  partySize: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  occasion: string;
  notes: string;
}

const OCCASIONS = [
  { value: "", label: "Kein besonderer Anlass" },
  { value: "Geburtstag", label: "Geburtstag" },
  { value: "Jubiläum", label: "Jubiläum" },
  { value: "Business", label: "Geschäftsessen" },
  { value: "Hochzeit", label: "Hochzeit" },
  { value: "Sonstiges", label: "Sonstiges" },
];

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}
function getFirstDayOfMonth(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

const MONTH_NAMES = [
  "Januar", "Februar", "März", "April", "Mai", "Juni",
  "Juli", "August", "September", "Oktober", "November", "Dezember",
];
const DAY_NAMES_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

export function BookingForm() {
  const [step, setStep] = useState<Step>("datetime");
  const [booking, setBooking] = useState<BookingState>({
    date: "", time: "", partySize: 2,
    firstName: "", lastName: "", email: "", phone: "",
    occasion: "", notes: "",
  });
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [done, setDone] = useState(false);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const settings = mockRestaurant.bookingSettings;
  const timeSlots = generateTimeSlots("18:00", "22:00", settings.slotIntervalMinutes);

  function selectDate(dateStr: string) {
    setBooking((b) => ({ ...b, date: dateStr, time: "" }));
  }

  const daysInMonth = getDaysInMonth(calMonth.year, calMonth.month);
  const firstDay = getFirstDayOfMonth(calMonth.year, calMonth.month);

  function shiftMonth(delta: number) {
    setCalMonth((c) => {
      let m = c.month + delta;
      let y = c.year;
      if (m < 0) { m = 11; y--; }
      if (m > 11) { m = 0; y++; }
      return { year: y, month: m };
    });
  }

  if (done) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
        <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center mb-2">
          <Check className="w-8 h-8 text-white" />
        </div>
        <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
          Reservierung bestätigt!
        </h2>
        <p className="text-[var(--color-on-surface-variant)] text-sm max-w-xs">
          Wir haben Ihre Bestätigung an <strong>{booking.email}</strong> gesendet. Wir freuen uns auf Ihren Besuch!
        </p>
        <div className="mt-4 bg-[var(--color-surface-container-low)] rounded-lg px-6 py-4 text-sm space-y-2 w-full max-w-xs">
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Datum</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.date}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Zeit</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.time} Uhr</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--color-on-surface-variant)]">Personen</span>
            <span className="font-medium text-[var(--color-on-surface)]">{booking.partySize}</span>
          </div>
        </div>
        <Button variant="tertiary" onClick={() => { setDone(false); setStep("datetime"); setBooking(b => ({ ...b, date: "", time: "" })); }}>
          Weitere Reservierung
        </Button>
      </div>
    );
  }

  return (
    <div className="w-full">
      {/* Step indicator */}
      <div className="flex items-center gap-0 mb-8">
        {(["datetime", "guest", "confirm"] as Step[]).map((s, i) => {
          const labels = ["Datum & Zeit", "Ihre Daten", "Bestätigung"];
          const isActive = step === s;
          const isPast =
            (s === "datetime") ||
            (s === "guest" && (step === "guest" || step === "confirm")) ||
            (s === "confirm" && step === "confirm");
          return (
            <div key={s} className="flex items-center flex-1">
              <div className="flex flex-col items-center gap-1">
                <div className={cn(
                  "w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors",
                  isActive
                    ? "gradient-primary text-white"
                    : isPast && !isActive
                    ? "bg-[var(--color-primary)]/10 text-[var(--color-primary)]"
                    : "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]"
                )}>
                  {i + 1}
                </div>
                <span className={cn("text-xs whitespace-nowrap", isActive ? "text-[var(--color-primary)] font-medium" : "text-[var(--color-on-surface-variant)]")}>
                  {labels[i]}
                </span>
              </div>
              {i < 2 && (
                <div className="flex-1 h-px bg-[var(--color-surface-container-high)] mx-2 mt-[-14px]" />
              )}
            </div>
          );
        })}
      </div>

      {/* Step 1: Date & Time */}
      {step === "datetime" && (
        <div className="space-y-6">
          {/* Party size */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
              Personenanzahl
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              {Array.from({ length: settings.maxPartySize }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  onClick={() => setBooking((b) => ({ ...b, partySize: n }))}
                  className={cn(
                    "w-10 h-10 rounded-md text-sm font-medium transition-colors",
                    booking.partySize === n
                      ? "gradient-primary text-white"
                      : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          {/* Calendar */}
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
              Datum
            </p>
            <div className="bg-[var(--color-surface-container-low)] rounded-lg p-4">
              {/* Month nav */}
              <div className="flex items-center justify-between mb-4">
                <button onClick={() => shiftMonth(-1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-display text-sm font-semibold text-[var(--color-on-surface)]">
                  {MONTH_NAMES[calMonth.month]} {calMonth.year}
                </span>
                <button onClick={() => shiftMonth(1)} className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              {/* Day headers */}
              <div className="grid grid-cols-7 mb-1">
                {DAY_NAMES_SHORT.map((d) => (
                  <div key={d} className="text-center text-[10px] font-bold uppercase tracking-[0.05em] text-[var(--color-outline)] py-1">
                    {d}
                  </div>
                ))}
              </div>
              {/* Days */}
              <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: firstDay }).map((_, i) => (
                  <div key={`empty-${i}`} />
                ))}
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const d = i + 1;
                  const dateStr = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                  const dateObj = new Date(calMonth.year, calMonth.month, d);
                  const isPast = dateObj < today;
                  const isSelected = booking.date === dateStr;
                  return (
                    <button
                      key={d}
                      disabled={isPast}
                      onClick={() => selectDate(dateStr)}
                      className={cn(
                        "aspect-square flex items-center justify-center text-sm rounded-md transition-colors",
                        isSelected && "gradient-primary text-white font-semibold",
                        !isSelected && !isPast && "hover:bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]",
                        isPast && "text-[var(--color-outline)] opacity-40 cursor-not-allowed"
                      )}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Time slots */}
          {booking.date && (
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-3">
                Uhrzeit
              </p>
              <div className="flex flex-wrap gap-2">
                {timeSlots.map((slot) => {
                  // Simulate some slots being taken
                  const taken = ["19:00", "20:00"].includes(slot);
                  return (
                    <button
                      key={slot}
                      disabled={taken}
                      onClick={() => setBooking((b) => ({ ...b, time: slot }))}
                      className={cn(
                        "px-3 h-9 rounded-md text-sm font-medium transition-colors",
                        booking.time === slot
                          ? "gradient-primary text-white"
                          : taken
                          ? "bg-[var(--color-surface-container-low)] text-[var(--color-outline)] opacity-50 cursor-not-allowed line-through"
                          : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
                      )}
                    >
                      {slot}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <Button
            disabled={!booking.date || !booking.time}
            onClick={() => setStep("guest")}
            className="w-full"
            size="lg"
          >
            Weiter
          </Button>
        </div>
      )}

      {/* Step 2: Guest details */}
      {step === "guest" && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Vorname"
              value={booking.firstName}
              onChange={(e) => setBooking((b) => ({ ...b, firstName: e.target.value }))}
              placeholder="Maria"
            />
            <Input
              label="Nachname"
              value={booking.lastName}
              onChange={(e) => setBooking((b) => ({ ...b, lastName: e.target.value }))}
              placeholder="Müller"
            />
          </div>
          <Input
            label="E-Mail"
            type="email"
            value={booking.email}
            onChange={(e) => setBooking((b) => ({ ...b, email: e.target.value }))}
            placeholder="maria@beispiel.de"
          />
          <Input
            label="Telefon"
            type="tel"
            value={booking.phone}
            onChange={(e) => setBooking((b) => ({ ...b, phone: e.target.value }))}
            placeholder="+49 151 ..."
          />
          <Select
            label="Anlass (optional)"
            value={booking.occasion}
            onChange={(e) => setBooking((b) => ({ ...b, occasion: e.target.value }))}
            options={OCCASIONS}
          />
          <div className="flex flex-col gap-1">
            <label className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
              Besondere Wünsche (optional)
            </label>
            <textarea
              value={booking.notes}
              onChange={(e) => setBooking((b) => ({ ...b, notes: e.target.value }))}
              placeholder="Allergien, besondere Wünsche..."
              rows={3}
              className="input-underline w-full py-2 text-sm text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] resize-none"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <Button variant="secondary" onClick={() => setStep("datetime")} className="flex-1">
              Zurück
            </Button>
            <Button
              disabled={!booking.firstName || !booking.lastName || !booking.email || !booking.phone}
              onClick={() => setStep("confirm")}
              className="flex-1"
              size="lg"
            >
              Weiter
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Confirm */}
      {step === "confirm" && (
        <div className="space-y-6">
          <div className="bg-[var(--color-surface-container-low)] rounded-lg p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-[var(--color-on-surface)] mb-4">
              Reservierungsdetails
            </h3>
            {[
              { label: "Datum", value: booking.date },
              { label: "Zeit", value: `${booking.time} Uhr` },
              { label: "Personen", value: `${booking.partySize} Person${booking.partySize > 1 ? "en" : ""}` },
              { label: "Name", value: `${booking.firstName} ${booking.lastName}` },
              { label: "E-Mail", value: booking.email },
              { label: "Telefon", value: booking.phone },
              ...(booking.occasion ? [{ label: "Anlass", value: booking.occasion }] : []),
              ...(booking.notes ? [{ label: "Wünsche", value: booking.notes }] : []),
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-4 text-sm">
                <span className="text-[var(--color-on-surface-variant)] flex-shrink-0">{label}</span>
                <span className="text-[var(--color-on-surface)] font-medium text-right">{value}</span>
              </div>
            ))}
          </div>

          <p className="text-xs text-[var(--color-on-surface-variant)]">
            Mit dem Klick auf „Jetzt reservieren" stimmen Sie unseren Nutzungsbedingungen und der Datenschutzerklärung zu.
          </p>

          <div className="flex gap-3">
            <Button variant="secondary" onClick={() => setStep("guest")} className="flex-1">
              Zurück
            </Button>
            <Button onClick={() => setDone(true)} className="flex-1" size="lg">
              Jetzt reservieren
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
