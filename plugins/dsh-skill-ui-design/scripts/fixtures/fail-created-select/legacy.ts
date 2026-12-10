/* fail-created-select: the dropdown is built in JavaScript, so the literal <select> tag never
   appears. document.createElement("select") is the same native control, and the record's
   platform-controls claim must still fail. */
export function legacySelect(host: HTMLElement): void {
  const el = document.createElement("select");
  el.innerHTML = "<option>Open</option>";
  host.appendChild(el);
}
