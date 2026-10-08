"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { getLoyaltyStrings, type GuestLang } from "@/lib/loyalty/guest-i18n";
import { MyField } from "../_components/field";

interface Account {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  locale: GuestLang;
}

export function SettingsForm({ account }: { account: Account }) {
  const router = useRouter();
  const s = getLoyaltyStrings(account.locale);
  const t = s.my;
  const [form, setForm] = useState({
    firstName: account.firstName,
    lastName: account.lastName,
    phone: account.phone ?? "",
    locale: account.locale,
  });
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ firstName?: string; lastName?: string }>({});

  function setField<K extends keyof typeof form>(k: K, v: (typeof form)[K]) {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
    setErrors((e) => ({ ...e, [k]: undefined }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const local: { firstName?: string; lastName?: string } = {};
    if (!form.firstName.trim()) local.firstName = s.errFirstName;
    if (!form.lastName.trim()) local.lastName = s.errLastName;
    setErrors(local);
    if (local.firstName || local.lastName) return;

    setLoading(true);
    try {
      const res = await fetch("/api/my/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(body?.error === "name_required" ? t.nameRequired : t.saveFailed);
        return;
      }
      setSaved(true);
      // The header, the navigation and this page follow the saved language.
      router.refresh();
    } catch {
      setError(s.errConnection);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <h2 className="font-semibold">{t.personalData}</h2>
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-4">
        <MyField
          label={s.firstName}
          value={form.firstName}
          onChange={(v) => setField("firstName", v)}
          autoComplete="given-name"
          maxLength={100}
          error={errors.firstName}
        />
        <MyField
          label={s.lastName}
          value={form.lastName}
          onChange={(v) => setField("lastName", v)}
          autoComplete="family-name"
          maxLength={100}
          error={errors.lastName}
        />
      </div>

      <div>
        <p className="text-sm font-medium mb-1">{s.email}</p>
        <p className="text-base break-all">{account.email}</p>
        <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">{t.emailFixed}</p>
      </div>

      <MyField
        label={s.phoneOptional}
        type="tel"
        value={form.phone}
        onChange={(v) => setField("phone", v)}
        autoComplete="tel"
        maxLength={50}
      />

      <div>
        <label htmlFor="my-language" className="block text-sm font-medium mb-1">
          {t.language}
        </label>
        <select
          id="my-language"
          value={form.locale}
          onChange={(e) => setField("locale", e.target.value === "en" ? "en" : "de")}
          className="w-full h-12 px-3 text-base rounded-md border border-[var(--color-outline-variant)] bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
        >
          <option value="de">{t.languageGerman}</option>
          <option value="en">{t.languageEnglish}</option>
        </select>
      </div>

      {error && (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3 pt-1">
        <Button type="submit" size="lg" disabled={loading}>
          {loading ? t.saving : t.save}
        </Button>
        {saved && (
          <span role="status" className="text-sm text-[var(--color-primary)] font-medium">
            {t.saved}
          </span>
        )}
      </div>
    </form>
  );
}
