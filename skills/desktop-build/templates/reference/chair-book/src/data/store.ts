import { openDatabase, type Row } from "../lib/db";

export type Client = Row & { name: string; phone: string };
export type BookingStatus = "booked" | "done" | "cancelled";
export type Booking = Row & { clientId: string; service: string; date: string; time: string; status: BookingStatus; notes: string };

export const SERVICES = ["Haircut", "Beard trim", "Haircut and beard", "Kids haircut", "Hot towel shave"];
export const STATUS_LABEL: Record<BookingStatus, string> = { booked: "Booked", done: "Done", cancelled: "Cancelled" };

const db = openDatabase("chair-book", 1, { clients: {}, bookings: { indexes: ["date", "clientId"] } });
export const clients = db.collection<Client>("clients");
export const bookings = db.collection<Booking>("bookings");

/** Today's date as YYYY-MM-DD in the shop's local time. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function byTime(a: Booking, b: Booking): number {
  return `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`);
}

export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

/** A client with bookings cannot be deleted: the bookings would point at nobody. */
export async function deleteClient(id: string): Promise<void> {
  const owned = (await bookings.all()).filter((b) => b.clientId === id);
  if (owned.length) {
    const c = await clients.get(id);
    throw new Error(`${c?.name ?? "This client"} has ${owned.length} booking${owned.length === 1 ? "" : "s"}. Delete those bookings first.`);
  }
  await clients.remove(id);
}
