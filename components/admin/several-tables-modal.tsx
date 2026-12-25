"use client";

/** "8 Tische mit 4 Plätzen, ab Nummer 12, im Garten": several tables in one go. */
import { useId, useState } from "react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { NumberInput, useNumberProblems } from "@/components/ui/number-input";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { useAdminStore } from "@/lib/store";
import { MAX_SEVERAL_TABLES, nextTableName, severalTableNames } from "@/lib/table-name";

/** Mounted while it is open. */
export function SeveralTablesModal({ onClose }: { onClose: () => void }) {
  const { tables, areas, refetchTables, showNotice } = useAdminStore();
  const next = nextTableName(tables.map((t) => t.name));
  const [count, setCount] = useState(5);
  const [seats, setSeats] = useState(4);
  // Until somebody types: going on from the tables there are, which may still be loading.
  const [ownNumber, setFirstNumber] = useState<number | null>(null);
  const [ownPrefix, setPrefix] = useState<string | null>(null);
  const firstNumber = ownNumber ?? next.number;
  const prefix = ownPrefix ?? next.prefix;
  const [areaId, setAreaId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = useNumberProblems();
  const formId = useId();

  const names = severalTableNames(prefix, firstNumber, count);
  const range = names.length > 1 ? `${names[0]} bis ${names[names.length - 1]}` : names[0];

  async function submit() {
    if (saving || problems.invalid) return;
    setSaving(true);
    setError(null);
    try {
      await api.admin.createTables({ count, seats, firstNumber, prefix, areaId: areaId || null });
      await refetchTables();
      showNotice({ text: `${range} angelegt.` });
      onClose();
    } catch (err) {
      setError(adminErrorMessage(err, "Die Tische konnten nicht angelegt werden."));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Mehrere Tische anlegen"
      className="max-w-md"
      error={error}
      footer={
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1 h-11" onClick={onClose} disabled={saving}>
            Abbrechen
          </Button>
          <Button type="submit" form={formId} className="flex-1 h-11" disabled={saving || problems.invalid}>
            <span className="truncate">{saving ? "Wird angelegt…" : `${range} anlegen`}</span>
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        noValidate
        className="grid grid-cols-2 gap-x-5 gap-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <NumberInput
          id="several-count"
          label="Tische"
          required
          min={1}
          max={MAX_SEVERAL_TABLES}
          value={count}
          onChange={setCount}
          onProblem={problems.report("count")}
        />
        <NumberInput
          id="several-seats"
          label="Plätze je Tisch"
          required
          min={1}
          max={50}
          value={seats}
          onChange={setSeats}
          onProblem={problems.report("seats")}
        />
        <Input id="several-prefix" label="Name vor der Nummer" value={prefix} maxLength={40} onChange={(e) => setPrefix(e.target.value)} />
        <NumberInput
          id="several-first"
          label="Ab Nummer"
          required
          min={0}
          max={9999}
          value={firstNumber}
          onChange={setFirstNumber}
          onProblem={problems.report("first")}
        />
        {areas.length > 0 && (
          <div className="col-span-2">
            <Select
              id="several-area"
              label="Bereich"
              value={areaId}
              onChange={(e) => setAreaId(e.target.value)}
              options={[{ value: "", label: "Kein Bereich" }, ...areas.map((a) => ({ value: a.id, label: a.name }))]}
            />
          </div>
        )}
      </form>
    </Modal>
  );
}
