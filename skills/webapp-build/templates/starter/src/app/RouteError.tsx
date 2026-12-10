import { isRouteErrorResponse, Link, useRouteError } from "react-router";

/** Shown when a screen throws while rendering or loading. The check-app gate treats it as a failure. */
export function RouteError() {
  const error = useRouteError();
  const detail = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : String(error);
  return (
    <main className="app-main">
      <section className="page" role="alert">
        <h1>Something went wrong</h1>
        <p>{detail}</p>
        <p>
          <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
            Reload the page
          </button>{" "}
          <Link to="/">Go to the start screen</Link>
        </p>
      </section>
    </main>
  );
}
