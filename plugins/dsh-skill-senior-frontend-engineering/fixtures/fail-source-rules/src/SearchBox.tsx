import { useEffect, useState } from "react";

export function SearchBox() {
  const [results, setResults] = useState<string[]>([]);

  useEffect(() => {
    fetch("/api/search?q=orders")
      .then((response) => response.json())
      .then((body: string[]) => setResults(body));
  }, []);

  return (
    <ul>
      {results.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}
