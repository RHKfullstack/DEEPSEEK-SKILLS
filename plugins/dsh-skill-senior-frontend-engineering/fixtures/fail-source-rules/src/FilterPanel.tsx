import { useEffect, useState } from "react";

type Row = { id: string; name: string };

export function FilterPanel(props: { initialQuery: string; rows: Row[] }) {
  const [query, setQuery] = useState(props.initialQuery);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    setQuery(props.initialQuery);
  }, []);

  return (
    <section>
      <p>Filter: {query}</p>
      <ul>
        {props.rows.map((row, index) => (
          <li key={index}>{row.name}</li>
        ))}
      </ul>
    </section>
  );
}
