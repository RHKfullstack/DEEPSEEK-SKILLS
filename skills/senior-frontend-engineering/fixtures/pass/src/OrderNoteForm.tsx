import { useState } from "react";

export function OrderNoteForm({ orderId }: { orderId: string }) {
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setSubmitError(null);
    try {
      const response = await fetch(`/api/orders/${orderId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note }),
      });
      if (!response.ok) throw new Error(`POST /api/orders/${orderId}/notes failed with ${response.status}`);
      setNote("");
    } catch (reason) {
      setSubmitError(reason instanceof Error ? reason.message : "The note could not be saved.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submitNote} aria-busy={pending}>
      <label htmlFor="order-note">Note</label>
      <textarea
        id="order-note"
        name="note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        aria-invalid={Boolean(submitError)}
        aria-describedby="order-note-error"
        autoComplete="off"
      />
      {submitError ? (
        <p id="order-note-error" role="alert">
          {submitError}
        </p>
      ) : null}
      <button type="submit" disabled={pending}>
        Save note
      </button>
    </form>
  );
}
