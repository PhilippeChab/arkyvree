import { GlobalStyles } from "@mui/material";
import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/lora";

import "@fontsource-variable/lora/wght-italic.css";
import { AUTH_STORAGE_KEY } from "@/shared/auth.ts";

import App from "./App.tsx";
import { reloadForStaleChunks } from "./lib/chunkReload.ts";
import { initSentry } from "./lib/sentry.ts";
import { useAuthStore } from "./stores/authStore.ts";
import { useDirtyFormsStore } from "./stores/dirtyFormsStore.ts";
import { GLOBAL_STYLES } from "./theme/globalStyles.ts";

initSentry();

window.addEventListener("vite:preloadError", () => {
  reloadForStaleChunks();
});

// Another tab changed who is signed in (signed in, out, or as another account, Sign In As): this one takes it too,
// which clears its cache and reconnects its socket (`createQueryClient`, `WebSocketProvider`), rather than showing one
// user while its requests run as another
window.addEventListener("storage", (event) => {
  if (event.key === AUTH_STORAGE_KEY) void useAuthStore.persist.rehydrate();
});

// Warn before tab close / browser refresh / navigation when any form
// has unsaved changes, the new version's Refresh among them
// (WebSocketProvider): the browser's own prompt, the one it asks.
window.addEventListener("beforeunload", (e) => {
  if (useDirtyFormsStore.getState().count > 0) {
    e.preventDefault();
    // Modern browsers ignore the message and show their own generic prompt;
    // returnValue must still be set for the prompt to fire.
    e.returnValue = "";
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GlobalStyles styles={GLOBAL_STYLES} />
    <App />
  </StrictMode>,
);
