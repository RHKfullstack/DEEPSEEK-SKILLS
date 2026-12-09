/* fail-default-output: the tells a scan can catch without a browser. */

export function DeleteInvoice({ id }) {
  const remove = () => {
    if (window.confirm("Delete this invoice?")) {
      fetch(`/api/invoices/${id}`, { method: "DELETE" });
    }
  };

  return (
    <div className="card">
      <button className="btn" aria-label="Delete invoice">🗑</button>
      <p className="page__sub">Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>
      <p className="page__sub">Prepared by John Doe</p>
      <span className="badge">✓</span>
      <button className="btn" onClick={remove}>Delete</button>
    </div>
  );
}
