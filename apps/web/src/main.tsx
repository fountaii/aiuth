import { RouterProvider } from "@tanstack/react-router";
import ReactDOM from "react-dom/client";

import { startAnalytics } from "./lib/analytics";
import { makeRouter } from "./router";

const router = makeRouter();
const rootElement = document.getElementById("app");

if (!rootElement) {
  throw new Error("Root element not found");
}

// The build already wrote this page's HTML. It stays on screen until the app is ready to replace it.
if (rootElement.innerHTML) await router.load();
for (const tag of document.head.querySelectorAll("[data-page]")) tag.remove();
ReactDOM.createRoot(rootElement).render(<RouterProvider router={router} />);
startAnalytics();
