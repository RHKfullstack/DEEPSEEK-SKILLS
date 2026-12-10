import { useCallback, useEffect, useState } from "react";
import type { Collection, Row } from "./db";

/** Every read has three outcomes on screen: loading, error with a retry, or the data (which may be empty). */
export type Query<T> =
  | { status: "loading" }
  | { status: "error"; error: Error; retry: () => void }
  | { status: "ready"; data: T };

type Settled<T> = { status: "loading" } | { status: "error"; error: Error } | { status: "ready"; data: T };

const toError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

function useLive<T>(read: () => Promise<T>, subscribe: (listener: () => void) => () => void, source: unknown, id?: string): Query<T> {
  const [state, setState] = useState<Settled<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const load = () =>
      read().then(
        (data) => live && setState({ status: "ready", data }),
        (e: unknown) => live && setState({ status: "error", error: toError(e) }),
      );
    load();
    const off = subscribe(load);
    return () => {
      live = false;
      off();
    };
    // read and subscribe are rebuilt every render; source and id are what they read, attempt re-runs on retry
  }, [source, id, attempt]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return state.status === "error" ? { ...state, retry } : state;
}

/** All records of a collection, newest first, kept current after every write. */
export function useCollection<T extends Row>(collection: Collection<T>): Query<T[]> {
  return useLive(() => collection.all(), (l) => collection.subscribe(l), collection);
}

/** One record by id; data is undefined when no record has that id. */
export function useRecord<T extends Row>(collection: Collection<T>, id: string | undefined): Query<T | undefined> {
  return useLive(() => (id ? collection.get(id) : Promise.resolve(undefined)), (l) => collection.subscribe(l), collection, id);
}
