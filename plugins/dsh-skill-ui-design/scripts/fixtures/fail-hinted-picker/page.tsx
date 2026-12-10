/* fail-hinted-picker: a date input carrying a typography class. */
export function DueDate() {
  return (
    <label htmlFor="due">Due date</label>
    <input id="due" type="date" className="hint-text" />
  );
}
