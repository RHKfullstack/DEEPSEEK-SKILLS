/* fail-native-select: the screen ships the browser's own control chrome. The listbox is a
   native <select>, and two platform pickers sit in the form with no styled field around
   them. The record claims platform-controls passes; the gate must read the source and
   refuse that claim. */

const STATUSES: string[] = ["Draft", "Sent", "Paid"];

export function InvoiceForm() {
  return (
    <form className="page">
      <label htmlFor="status">Status</label>
      <select id="status" name="status">
        {STATUSES.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>

      <label htmlFor="due">Due date</label>
      <input id="due" name="due" type="date" />

      <label htmlFor="scan">Signed copy</label>
      <input id="scan" name="scan" type="file" />

      <button className="primary-btn" type="submit">Save invoice</button>
    </form>
  );
}
