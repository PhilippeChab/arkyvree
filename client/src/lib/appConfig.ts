import type { AppConfig } from "@/shared/appConfig.ts";

const EMPTY_CONFIG: AppConfig = {
  googleClientId: null,
  sentryDsn: null,
  sentryEnvironment: null,
  sentryRelease: null,
};

/** Reads the runtime configuration injected into `#app-config` by the server or Vite dev server. */
export function readAppConfig(): AppConfig {
  const element = typeof document === "undefined" ? null : document.getElementById("app-config");
  if (!element?.textContent) return EMPTY_CONFIG;
  try {
    return JSON.parse(element.textContent) as AppConfig;
  } catch {
    return EMPTY_CONFIG;
  }
}
