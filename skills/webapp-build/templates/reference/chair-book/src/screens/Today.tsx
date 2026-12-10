import { useMemo } from "react";
import { Link } from "react-router";
import { bookings, byTime, clients, formatDate, today } from "../data/store";
import { useCollection } from "../lib/useCollection";
import { Empty, ErrorState, Loading } from "../ui/States";
import { BookingRow } from "./Bookings";

export function Today() {
  const all = useCollection(bookings);
  const people = useCollection(clients);
  const day = today();
  const names = useMemo(() => new Map(people.status === "ready" ? people.data.map((c) => [c.id, c.name]) : []), [people]);
  const todays = useMemo(() => (all.status === "ready" ? all.data.filter((b) => b.date === day && b.status !== "cancelled").sort(byTime) : []), [all, day]);
  const upcoming = useMemo(() => (all.status === "ready" ? all.data.filter((b) => b.date > day && b.status === "booked").length : 0), [all, day]);

  return (
    <section className="page">
      <div className="page-head">
        <h1>Today</h1>
        <Link className="btn btn-primary" to="/bookings/new">
          New booking
        </Link>
      </div>
      <p className="muted">{formatDate(day)}</p>
      {(all.status === "loading" || people.status === "loading") && <Loading label="Loading today's bookings" />}
      {all.status === "error" && <ErrorState title="Bookings could not be loaded" error={all.error} retry={all.retry} />}
      {people.status === "error" && <ErrorState title="Clients could not be loaded" error={people.error} retry={people.retry} />}
      {all.status === "ready" && people.status === "ready" && (
        <>
          <div className="stats">
            <p>
              <strong>{todays.filter((b) => b.status === "booked").length}</strong> still to come today
            </p>
            <p>
              <strong>{todays.filter((b) => b.status === "done").length}</strong> done today
            </p>
            <p>
              <strong>{upcoming}</strong> booked for later days
            </p>
          </div>
          {todays.length === 0 ? (
            <Empty title="Nothing booked for today" body="New bookings for today show up here in time order." />
          ) : (
            <ul className="rows">
              {todays.map((b) => (
                <BookingRow key={b.id} b={b} client={names.get(b.clientId) ?? "Unknown client"} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
