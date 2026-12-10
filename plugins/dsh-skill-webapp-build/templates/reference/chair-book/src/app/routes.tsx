import { createBrowserRouter } from "react-router";
import { BookingDetail } from "../screens/BookingDetail";
import { BookingNew } from "../screens/BookingNew";
import { Bookings } from "../screens/Bookings";
import { Clients } from "../screens/Clients";
import { Today } from "../screens/Today";
import { Layout } from "./Layout";
import { NotFound } from "./NotFound";
import { RouteError } from "./RouteError";

// One route per screen in app-spec.json. The index route ("/") is the first screen the owner sees.
export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Today /> },
      { path: "bookings", element: <Bookings /> },
      { path: "bookings/new", element: <BookingNew /> },
      { path: "bookings/:id", element: <BookingDetail /> },
      { path: "clients", element: <Clients /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
