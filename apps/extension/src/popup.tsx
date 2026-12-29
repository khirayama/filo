import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initAnnouncer } from "../../web/src/lib/announce";
import { applyStoredTheme } from "../../web/src/lib/theme";
import { App } from "./App";

applyStoredTheme();
initAnnouncer();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
