import { addDaysStr, todayStr } from "@/lib/dates";
import { primaryButtonClass } from "@/components/marketing/page-shell";
import { MOST_GUESTS, TIME_CHOICES, type TableSearch } from "@/lib/directory/search";
import { directoryTexts } from "@/lib/directory/texts";

const label = "text-base font-medium text-[var(--color-on-surface)]";
const field =
  "input-underline min-h-12 w-full bg-transparent text-lg font-medium text-[var(--color-on-surface)] placeholder:font-normal placeholder:text-[var(--color-outline)]";

/**
 * Where, when and for how many. A plain form: it works without scripts, and
 * the address it leads to can be shared.
 *
 * `within`: on a restaurant's page only the day and the party are asked.
 */
export function SearchForm({ search, query, within }: { search: TableSearch; query?: string; within?: string }) {
  const t = directoryTexts(search.lang);
  const today = todayStr();
  return (
    <form action={within ?? "/restaurants"} className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-3 lg:items-end">
      {!within && (
        <label className={`flex flex-col ${label}`}>
          {t.what}
          <input
            type="search"
            name="suche"
            defaultValue={query ?? search.query}
            placeholder={t.whatExample}
            maxLength={80}
            autoComplete="off"
            className={field}
          />
        </label>
      )}
      <div className={`grid gap-x-5 ${within ? "grid-cols-2 lg:col-span-2 lg:gap-x-8" : "grid-cols-[1.5fr_1fr_1fr]"}`}>
        <label className={`flex min-w-0 flex-col ${label}`}>
          {t.date}
          <input
            type="date"
            name="datum"
            defaultValue={search.date}
            min={today}
            max={addDaysStr(today, 730)}
            required
            className={field}
          />
        </label>
        {!within && (
          <label className={`flex min-w-0 flex-col ${label}`}>
            {t.time}
            <select name="zeit" defaultValue={search.time} className={field}>
              {TIME_CHOICES.map((time) => (
                <option key={time}>{time}</option>
              ))}
            </select>
          </label>
        )}
        <label className={`flex min-w-0 flex-col ${label}`}>
          {t.guests}
          <select name="personen" defaultValue={search.partySize} className={field}>
            {Array.from({ length: MOST_GUESTS }, (_, i) => (
              <option key={i}>{i + 1}</option>
            ))}
          </select>
        </label>
      </div>
      {search.lang !== "de" && <input type="hidden" name="lang" value={search.lang} />}
      <button type="submit" className={`cursor-pointer ${primaryButtonClass}`}>
        {within ? t.showTimes : t.search}
      </button>
    </form>
  );
}
