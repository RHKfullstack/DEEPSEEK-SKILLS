import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { NotFoundError, openDatabase, type Row } from "./db";

type Note = Row & { title: string; done: boolean };
let n = 0;
const fresh = () => openDatabase(`test-${++n}`, 1, { notes: { indexes: ["done"] } });

describe("collection", () => {
  it("adds a record with an id and timestamps, and reads it back", async () => {
    const notes = fresh().collection<Note>("notes");
    const row = await notes.add({ title: "Call the bank", done: false });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.createdAt).toBe(row.updatedAt);
    expect(await notes.get(row.id)).toEqual(row);
  });

  it("lists newest first", async () => {
    const notes = fresh().collection<Note>("notes");
    const first = await notes.add({ title: "first", done: false });
    await new Promise((r) => setTimeout(r, 5));
    const second = await notes.add({ title: "second", done: false });
    expect((await notes.all()).map((x) => x.id)).toEqual([second.id, first.id]);
  });

  it("updates in place and keeps createdAt", async () => {
    const notes = fresh().collection<Note>("notes");
    const row = await notes.add({ title: "draft", done: false });
    await new Promise((r) => setTimeout(r, 5));
    const next = await notes.update(row.id, { done: true });
    expect(next).toMatchObject({ id: row.id, title: "draft", done: true, createdAt: row.createdAt });
    expect(next.updatedAt > row.updatedAt).toBe(true);
    expect(await notes.get(row.id)).toEqual(next);
  });

  it("refuses to update a record that does not exist", async () => {
    const notes = fresh().collection<Note>("notes");
    await expect(notes.update("missing", { done: true })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("removes and clears", async () => {
    const notes = fresh().collection<Note>("notes");
    const a = await notes.add({ title: "a", done: false });
    await notes.add({ title: "b", done: false });
    await notes.remove(a.id);
    expect((await notes.all()).map((x) => x.title)).toEqual(["b"]);
    await notes.clear();
    expect(await notes.all()).toEqual([]);
  });

  it("keeps data across a second connection to the same database", async () => {
    const name = `test-${++n}`;
    const one = openDatabase(name, 1, { notes: {} });
    const row = await one.collection<Note>("notes").add({ title: "kept", done: false });
    await one.close();
    const two = openDatabase(name, 1, { notes: {} });
    expect(await two.collection<Note>("notes").get(row.id)).toEqual(row);
  });

  it("notifies subscribers after every write, and stops after unsubscribe", async () => {
    const notes = fresh().collection<Note>("notes");
    let calls = 0;
    const off = notes.subscribe(() => calls++);
    const row = await notes.add({ title: "x", done: false });
    await notes.update(row.id, { done: true });
    await notes.remove(row.id);
    off();
    await notes.add({ title: "y", done: false });
    expect(calls).toBe(3);
  });

  it("refuses a store that was not declared", () => {
    expect(() => fresh().collection("nope")).toThrow(/not a store/);
  });
});
