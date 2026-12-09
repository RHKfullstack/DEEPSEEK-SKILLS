import { useEffect, useState } from "react";

export type Order = { id: string; reference: string };

export function useOrders(status: string, attempt: number) {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ status });
    setLoadError(null);
    fetch(`/api/orders?${query.toString()}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`GET /api/orders failed with ${response.status}`);
        return response.json();
      })
      .then((body: { data: Order[] }) => setOrders(body.data))
      .catch((reason: Error) => {
        if (reason.name !== "AbortError") setLoadError(reason.message);
      });
    return () => controller.abort();
  }, [status, attempt]);

  return { orders, loadError };
}
