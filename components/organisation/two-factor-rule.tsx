"use client";

import { useEffect, useId, useState } from "react";
import { InlineError, Muted, SectionTitle } from "@/components/admin/access/ui";
import { accessRequest, useAccessAction } from "@/components/admin/access/request";
import type { OrganisationTwoFactor } from "@/lib/two-factor/people";

/**
 * "Zwei-Faktor-Anmeldung für alle": the organisation owner asks the whole
 * team for it. Shown on the team page and on the organisation's user list
 * to whoever manages the organisation's users.
 */
export function TwoFactorRule() {
  const id = useId();
  const [rule, setRule] = useState<OrganisationTwoFactor | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const save = useAccessAction();

  useEffect(() => {
    let cancelled = false;
    accessRequest<OrganisationTwoFactor>("/api/platform/my-organisation/two-factor")
      .then((answer) => !cancelled && setRule(answer))
      .catch((err: Error) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section aria-labelledby={`${id}-title`} className="max-w-2xl" data-testid="two-factor-rule">
      <SectionTitle id={`${id}-title`}>Zwei-Faktor-Anmeldung</SectionTitle>
      <InlineError message={loadError} className="mt-2" />
      {rule && (
        <>
          <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-sm text-[var(--color-on-surface)]">
            <input
              type="checkbox"
              checked={rule.required}
              disabled={save.pending}
              aria-describedby={`${id}-text`}
              onChange={async (e) => {
                const required = e.target.checked;
                // Shown at once, taken back when the server refuses.
                setRule({ ...rule, required });
                const answer = await save.run(() =>
                  accessRequest<OrganisationTwoFactor>("/api/platform/my-organisation/two-factor", {
                    method: "PUT",
                    json: { required },
                  }),
                );
                setRule(answer ?? rule);
              }}
              className="h-5 w-5 flex-shrink-0 accent-[var(--color-primary)]"
            />
            Für alle in der Organisation Pflicht
          </label>
          <div id={`${id}-text`}>
            <Muted className="mt-1">
              Wer noch keine hat, richtet sie beim nächsten Seitenaufruf ein und kann erst danach weiterarbeiten. Geräte
              der Staff App bleiben angemeldet.
            </Muted>
            {rule.without.length > 0 && <Muted className="mt-2">Noch ohne: {rule.without.join(", ")}</Muted>}
          </div>
          <InlineError message={save.error} className="mt-2" />
        </>
      )}
    </section>
  );
}
