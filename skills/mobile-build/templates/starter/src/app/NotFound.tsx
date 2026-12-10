import { Link } from "react-router";

export function NotFound() {
  return (
    <section className="page">
      <h1>Page not found</h1>
      <p>This address does not match any screen of the app.</p>
      <p>
        <Link to="/">Go to the start screen</Link>
      </p>
    </section>
  );
}
