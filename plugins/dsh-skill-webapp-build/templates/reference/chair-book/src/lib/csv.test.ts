import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("toCsv", () => {
  it("writes a header and rows with CRLF line ends", () => {
    expect(toCsv(["a", "b"], [["1", 2]])).toBe("a,b\r\n1,2\r\n");
  });
  it("quotes commas, quotes and line breaks", () => {
    expect(toCsv(["note"], [['said "hi", left'], ["two\nlines"]])).toBe('note\r\n"said ""hi"", left"\r\n"two\nlines"\r\n');
  });
});
