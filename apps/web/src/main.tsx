import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import "@fontsource/ibm-plex-sans-arabic/400.css";
import "@fontsource/ibm-plex-sans-arabic/600.css";
import "@fontsource/ibm-plex-sans-arabic/700.css";
import "./styles.css";
import "./styles-setup.css";
import "./styles-guests.css";
import "./styles-people.css";
import "./styles-smart.css";
import "./styles-invites.css";
import "./styles-shell.css";
import "./styles-overview.css";
import "./styles-design.css";
import { App } from "./App.tsx";
import { hearRefusals } from "./lib/access.ts";
import { applyLang } from "./lib/i18n.ts";
import { holdLoadErrors } from "./lib/monitoring.ts";
import { appQueryClient } from "./lib/queryClient.ts";
import { letGoOfTappedSummary } from "./lib/tappedSummary.ts";

holdLoadErrors();
applyLang();
document.addEventListener("click", letGoOfTappedSummary);

const queryClient = appQueryClient();
hearRefusals(queryClient);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
