import { useEffect, useState } from "react";

type Row = { id: string; label: string };

export function ReportFilter() {
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    fetch("/api/report/rows")
      .then((response) => response.json())
      .then((payload) => {
        console.log("rows loaded", payload);
        setRows(payload);
      })
      .catch(() => {});
  }, []);

  return (
    <ul>
      {rows.map((row: Row, index) => (
        <li key={index}>{row.label}</li>
      ))}
    </ul>
  );
}
