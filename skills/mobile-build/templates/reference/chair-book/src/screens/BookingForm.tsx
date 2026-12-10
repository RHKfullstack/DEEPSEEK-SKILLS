import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import type { Booking, Client } from "../data/store";
import { SERVICES, today } from "../data/store";
import { Button } from "../ui/Button";
import { SelectField, TextArea, TextField } from "../ui/Field";
import { Empty } from "../ui/States";

export type BookingInput = Pick<Booking, "clientId" | "service" | "date" | "time" | "notes">;

type Props = {
  clients: Client[];
  initial?: BookingInput;
  submitLabel: string;
  onSubmit: (input: BookingInput) => Promise<void>;
  onCancel?: () => void;
};

export function BookingForm({ clients, initial, submitLabel, onSubmit, onCancel }: Props) {
  const [value, setValue] = useState<BookingInput>(initial ?? { clientId: "", service: SERVICES[0], date: today(), time: "09:00", notes: "" });
  const [errors, setErrors] = useState<Partial<Record<keyof BookingInput, string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!clients.length) {
    return <Empty title="Add a client first" body="A booking belongs to a client. Add the client, then come back to book." action={<Link className="btn btn-primary" to="/clients">Go to clients</Link>} />;
  }

  const set = <K extends keyof BookingInput>(key: K, v: BookingInput[K]) => setValue((s) => ({ ...s, [key]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!value.clientId) next.clientId = "Choose the client.";
    if (!value.date) next.date = "Choose the day.";
    if (!value.time) next.time = "Choose the time.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    setFailure(null);
    try {
      await onSubmit({ ...value, notes: value.notes.trim() });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form-grid" onSubmit={submit} noValidate>
      <SelectField
        label="Client"
        value={value.clientId}
        onChange={(e) => set("clientId", e.target.value)}
        error={errors.clientId}
        options={[{ value: "", label: "Choose a client" }, ...clients.map((c) => ({ value: c.id, label: c.name }))]}
      />
      <SelectField label="Service" value={value.service} onChange={(e) => set("service", e.target.value)} options={SERVICES.map((s) => ({ value: s, label: s }))} />
      <div className="form-row">
        <TextField label="Date" type="date" value={value.date} onChange={(e) => set("date", e.target.value)} error={errors.date} />
        <TextField label="Time" type="time" value={value.time} onChange={(e) => set("time", e.target.value)} error={errors.time} step={900} />
      </div>
      <TextArea label="Notes" rows={3} value={value.notes} onChange={(e) => set("notes", e.target.value)} hint="Optional. Visible only in the shop." />
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      <div className="actions">
        <Button type="submit" busy={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
