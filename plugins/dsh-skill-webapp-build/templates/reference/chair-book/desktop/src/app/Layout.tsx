import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { useMenuCommands } from "../lib/desktop";
import { ToastProvider } from "../ui/Toast";
import { APP_NAME } from "./config";
import { NAV } from "./nav";

export function Layout() {
  const navigate = useNavigate();
  useMenuCommands({ "new-booking": () => navigate("/bookings/new") });
  return (
    <ToastProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <Link to="/" className="app-name">
          {APP_NAME}
        </Link>
        {NAV.length > 0 && (
          <nav aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.to === "/"}>
                {item.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>
      <main id="main" className="app-main" tabIndex={-1}>
        <Outlet />
      </main>
    </ToastProvider>
  );
}
