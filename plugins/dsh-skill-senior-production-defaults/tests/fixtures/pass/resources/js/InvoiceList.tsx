import { useEffect, useState } from "react";

type Invoice = { id: string; number: string; totalCents: number };

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; invoices: Invoice[] };

export function InvoiceList({ userId }: { userId: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    fetch(`/api/users/${userId}/invoices`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`invoices request failed with ${response.status}`);
        }

        return response.json() as Promise<Invoice[]>;
      })
      .then((invoices) => setState({ kind: "ready", invoices }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        setState({
          kind: "error",
          message: error instanceof Error ? error.message : "request failed",
        });
      });

    return () => controller.abort();
  }, [userId]);

  if (state.kind === "loading") {
    return <p>Loading invoices</p>;
  }

  if (state.kind === "error") {
    return <p role="alert">{state.message}</p>;
  }

  if (state.invoices.length === 0) {
    return <p>No invoices yet</p>;
  }

  return (
    <ul>
      {state.invoices.map((invoice) => (
        <li key={invoice.id}>
          {invoice.number} - {formatCents(invoice.totalCents)}
        </li>
      ))}
    </ul>
  );
}

function formatCents(cents: number): string {
  return (cents / 100).toFixed(2);
}
