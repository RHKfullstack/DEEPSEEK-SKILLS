import { useNavigate } from "react-router";
import { bookings, clients } from "../data/store";
import { useCollection } from "../lib/useCollection";
import { ErrorState, Loading } from "../ui/States";
import { useToast } from "../ui/Toast";
import { BookingForm } from "./BookingForm";

export function BookingNew() {
  const people = useCollection(clients);
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <section className="page">
      <h1>New booking</h1>
      {people.status === "loading" && <Loading label="Loading clients" />}
      {people.status === "error" && <ErrorState title="Clients could not be loaded" error={people.error} retry={people.retry} />}
      {people.status === "ready" && (
        <BookingForm
          clients={[...people.data].sort((a, b) => a.name.localeCompare(b.name))}
          submitLabel="Save booking"
          onSubmit={async (input) => {
            const b = await bookings.add({ ...input, status: "booked" });
            toast("Booking saved");
            navigate(`/bookings/${b.id}`);
          }}
          onCancel={() => navigate("/bookings")}
        />
      )}
    </section>
  );
}
