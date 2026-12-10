// The desktop bookings list: the same rows and filter, with the CSV written through the native dialog.

import { useMemo, useState } from "react";
import { Link } from "react-router";
import { bookings, byTime, clients, formatDate, STATUS_LABEL, type Booking, type BookingStatus, today } from "../data/store";
import { toCsv } from "../lib/csv";
import { desktop } from "../lib/desktop";
import { useCollection } from "../lib/useCollection";
import { Button } from "../ui/Button";
import { ChoiceField, TextField } from "../ui/Field";
import { Empty, ErrorState, Loading } from "../ui/States";
import { useToast } from "../ui/Toast";

type Filter = "all" | BookingStatus;

export function BookingRow({ b, client }: { b: Booking; client: string }) {
  return (
    <li className="row-item">
      <Link to={`/bookings/${b.id}`} className="row-link">
        <strong>{client}</strong>
        <span>{b.service}</span>
        <span className="muted">
          {formatDate(b.date)} · {b.time}
        </span>
      </Link>
      <span className={`badge badge-${b.status}`}>{STATUS_LABEL[b.status]}</span>
    </li>
  );
}

export function Bookings() {
  const all = useCollection(bookings);
  const people = useCollection(clients);
  const toast = useToast();
  const [status, setStatus] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const names = useMemo(() => new Map(people.status === "ready" ? people.data.map((c) => [c.id, c.name]) : []), [people]);
  const shown = useMemo(() => {
    if (all.status !== "ready") return [];
    const q = query.trim().toLowerCase();
    return all.data
      .filter((b) => status === "all" || b.status === status)
      .filter((b) => !q || (names.get(b.clientId) ?? "").toLowerCase().includes(q))
      .sort(byTime);
  }, [all, status, query, names]);

  const exportCsv = async () => {
    const rows = shown.map((b) => [b.date, b.time, names.get(b.clientId) ?? "", b.service, STATUS_LABEL[b.status], b.notes]);
    const csv = toCsv(["Date", "Time", "Client", "Service", "Status", "Notes"], rows);
    try {
      const saved = await desktop().saveTextFile(`bookings-${today()}.csv`, csv, [{ name: "CSV", extensions: ["csv"] }]);
      if (saved) toast(`Saved ${rows.length} booking${rows.length === 1 ? "" : "s"} to ${saved}`);
    } catch (e) {
      toast(`Could not save the file: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <section className="page">
      <div className="page-head">
        <h1>Bookings</h1>
        <div className="actions">
          <Button variant="secondary" onClick={exportCsv} disabled={!shown.length}>
            Export CSV
          </Button>
          <Link className="btn btn-primary" to="/bookings/new">
            New booking
          </Link>
        </div>
      </div>
      <div className="form-row filters">
        <ChoiceField
          label="Status"
          value={status}
          onValueChange={(next) => setStatus(next as Filter)}
          options={[{ value: "all", label: "All" }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))]}
        />
        <TextField label="Search by client" type="search" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </div>
      {(all.status === "loading" || people.status === "loading") && <Loading label="Loading bookings" />}
      {all.status === "error" && <ErrorState title="Bookings could not be loaded" error={all.error} retry={all.retry} />}
      {people.status === "error" && <ErrorState title="Clients could not be loaded" error={people.error} retry={people.retry} />}
      {all.status === "ready" && people.status === "ready" && all.data.length === 0 && (
        <Empty title="No bookings yet" body="Book a client in for a service and it shows up here." action={<Link className="btn btn-primary" to="/bookings/new">Book a client</Link>} />
      )}
      {all.status === "ready" && people.status === "ready" && all.data.length > 0 && shown.length === 0 && <Empty title="No booking matches" body="Change the status or the search." />}
      {shown.length > 0 && people.status === "ready" && (
        <ul className="rows">
          {shown.map((b) => (
            <BookingRow key={b.id} b={b} client={names.get(b.clientId) ?? "Unknown client"} />
          ))}
        </ul>
      )}
    </section>
  );
}
