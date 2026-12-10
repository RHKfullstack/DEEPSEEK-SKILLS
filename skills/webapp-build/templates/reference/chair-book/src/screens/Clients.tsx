import { useState, type FormEvent } from "react";
import { clients, deleteClient, type Client } from "../data/store";
import { useCollection } from "../lib/useCollection";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/Dialog";
import { TextField } from "../ui/Field";
import { Empty, ErrorState, Loading } from "../ui/States";
import { useToast } from "../ui/Toast";

export function Clients() {
  const list = useCollection(clients);
  const toast = useToast();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Client | null>(null);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Write the client's name.");
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      await clients.add({ name: name.trim(), phone: phone.trim() });
      toast(`${name.trim()} added`);
      setName("");
      setPhone("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page">
      <h1>Clients</h1>
      <form className="card form-row" onSubmit={add} noValidate>
        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} error={error} autoComplete="off" />
        <TextField label="Phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
        <div className="actions actions-end">
          <Button type="submit" busy={busy}>
            Add client
          </Button>
        </div>
      </form>
      {list.status === "loading" && <Loading label="Loading clients" />}
      {list.status === "error" && <ErrorState title="Clients could not be loaded" error={list.error} retry={list.retry} />}
      {list.status === "ready" && list.data.length === 0 && <Empty title="No clients yet" body="Add the first client with the form above." />}
      {list.status === "ready" && list.data.length > 0 && (
        <ul className="rows">
          {list.data.map((c) => (
            <li key={c.id} className="row-item">
              <div>
                <strong>{c.name}</strong>
                {c.phone && <span className="muted"> · {c.phone}</span>}
              </div>
              <Button variant="ghost" onClick={() => setRemoving(c)}>
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={removing !== null}
        title="Delete client?"
        body={<p>{removing?.name} will be removed from the client list.</p>}
        confirmLabel="Delete client"
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await deleteClient(removing.id);
          toast(`${removing.name} deleted`);
          setRemoving(null);
        }}
      />
    </section>
  );
}
