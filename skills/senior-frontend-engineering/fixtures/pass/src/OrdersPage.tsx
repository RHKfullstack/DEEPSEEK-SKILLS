import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { OrderNoteForm } from "./OrderNoteForm";
import { useOrders } from "./useOrders";

const STATUSES = ["all", "open", "closed"] as const;
type StatusFilter = (typeof STATUSES)[number];

export function OrdersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("status");
  const status: StatusFilter = STATUSES.includes(requested as StatusFilter)
    ? (requested as StatusFilter)
    : "all";

  const [attempt, setAttempt] = useState(0);
  const { orders, loadError } = useOrders(status, attempt);

  const setStatus = (next: StatusFilter) => {
    const params = new URLSearchParams(searchParams);
    if (next === "all") params.delete("status");
    else params.set("status", next);
    setSearchParams(params, { replace: true });
  };

  if (loadError) {
    return (
      <>
        <h1>Orders</h1>
        <section role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </button>
        </section>
      </>
    );
  }

  if (orders === null) {
    return (
      <>
        <h1>Orders</h1>
        <div className="orders-skeleton" aria-busy="true" />
      </>
    );
  }

  if (orders.length === 0) {
    return (
      <>
        <h1>Orders</h1>
        <p>No orders match this filter. Clear the filter or create the first order.</p>
      </>
    );
  }

  return (
    <>
      <h1>Orders</h1>
      <div role="group" aria-label="Status filter">
        {STATUSES.map((option) => (
          <button key={option} type="button" aria-pressed={status === option} onClick={() => setStatus(option)}>
            {option}
          </button>
        ))}
      </div>
      <ul>
        {orders.map((order) => (
          <li key={order.id}>{order.reference}</li>
        ))}
      </ul>
      <OrderNoteForm orderId={orders[0].id} />
    </>
  );
}
