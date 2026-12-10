/* fail-skipped-select: a real native <select> inside a folder the record's own sourceScan.skip
   names. The platform-controls scan may not be told not to look. */
export function Home() {
  return (
    <div>
      <label htmlFor="status">Status</label>
      <select id="status"><option>Open</option></select>
    </div>
  );
}
