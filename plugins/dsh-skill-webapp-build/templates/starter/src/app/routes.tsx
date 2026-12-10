import { createBrowserRouter } from "react-router";
import { Layout } from "./Layout";
import { NotFound } from "./NotFound";
import { RouteError } from "./RouteError";

// One route per screen in app-spec.json. The index route ("/") is the first screen the owner sees.
export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    errorElement: <RouteError />,
    children: [{ path: "*", element: <NotFound /> }],
  },
]);
