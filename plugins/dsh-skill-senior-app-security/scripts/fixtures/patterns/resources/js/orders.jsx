export function OrderNote({ note }) {
  const el = document.getElementById('note');
  el.innerHTML = note.html;
  return <div dangerouslySetInnerHTML={{ __html: note.html }} />;
}
