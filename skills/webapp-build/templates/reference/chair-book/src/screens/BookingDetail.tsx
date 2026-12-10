import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { bookings, clients, formatDate, STATUS_LABEL, type BookingStatus } from "../data/store";
import { useCollection, useRecord } from "../lib/useCollection";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/Dialog";
import { Empty, ErrorState, Loading } from "../ui/States";
import { useToast } from "../ui/Toast";
import { BookingForm } from "./BookingForm";

export function BookingDetail() {
  const { id } = useParams();
  const record = useRecord(bookings, id);
  const people = useCollection(clients);
  const navigate = useNavigate();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);

  if (record.status === "loading" || people.status === "loading") return <Loading label="Loading the booking" />;
  if (record.status === "error") return <ErrorState title="The booking could not be loaded" error={record.error} retry={record.retry} />;
  if (people.status === "error") return <ErrorState title="Clients could not be loaded" error={people.error} retry={people.retry} />;
  const b = record.data;
  if (!b) return <Empty title="This booking no longer exists" body="It may have been deleted." action={<Link className="btn btn-primary" to="/bookings">Back to bookings</Link>} />;
  const client = people.data.find((c) => c.id === b.clientId);

  const setStatus = async (status: BookingStatus, message: string) => {
    setBusy(true);
    try {
      await bookings.update(b.id, { status });
      toast(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="page">
      <p>
        <Link to="/bookings">Back to bookings</Link>
      </p>
      <div className="page-head">
        <h1>
          {client?.name ?? "Unknown client"} · {b.service}
        </h1>
        <span className={`badge badge-${b.status}`}>{STATUS_LABEL[b.status]}</span>
      </div>
      {editing ? (
        <BookingForm
          clients={people.data}
          initial={{ clientId: b.clientId, service: b.service, date: b.date, time: b.time, notes: b.notes }}
          submitLabel="Save changes"
          onSubmit={async (input) => {
            await bookings.update(b.id, input);
            toast("Changes saved");
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <dl className="facts card">
            <div>
              <dt>Status</dt>
              <dd>{STATUS_LABEL[b.status]}</dd>
            </div>
            <div>
              <dt>When</dt>
              <dd>
                {formatDate(b.date)} at {b.time}
              </dd>
            </div>
            <div>
              <dt>Service</dt>
              <dd>{b.service}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{client?.phone || "No phone on file"}</dd>
            </div>
            <div>
              <dt>Notes</dt>
              <dd>{b.notes || "No notes"}</dd>
            </div>
          </dl>
          <div className="actions">
            {b.status === "booked" && (
              <>
                <Button onClick={() => setStatus("done", "Marked as done")} busy={busy}>
                  Mark done
                </Button>
                <Button variant="secondary" onClick={() => setStatus("cancelled", "Booking cancelled")} busy={busy}>
                  Cancel booking
                </Button>
              </>
            )}
            {b.status !== "booked" && (
              <Button variant="secondary" onClick={() => setStatus("booked", "Booking reopened")} busy={busy}>
                Reopen booking
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button variant="danger" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={deleting}
        title="Delete booking?"
        body={<p>This removes the booking for {client?.name ?? "this client"}. It cannot be undone.</p>}
        confirmLabel="Delete booking"
        danger
        onCancel={() => setDeleting(false)}
        onConfirm={async () => {
          await bookings.remove(b.id);
          toast("Booking deleted");
          navigate("/bookings");
        }}
      />
    </section>
  );
}
