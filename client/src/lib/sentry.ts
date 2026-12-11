import type * as SentryNamespace from "@sentry/react";

import { sentryDataCollection } from "@/shared/sentryDataCollection.ts";

import { readAppConfig } from "./appConfig.ts";

type SentryModule = typeof SentryNamespace;

let sentryPromise: Promise<SentryModule> | null = null;

function loadSentry(): Promise<SentryModule> | null {
  if (!readAppConfig().sentryDsn) return null;
  if (!sentryPromise) sentryPromise = import("@sentry/react");
  return sentryPromise;
}

/** Captures an exception in Sentry when Sentry is enabled; no-op when unconfigured. */
export function captureException(error: unknown, extra?: Record<string, unknown>) {
  const pending = loadSentry();
  if (!pending) return;
  void pending.then((Sentry) => {
    Sentry.captureException(error, extra ? { extra } : undefined);
  });
}

/**
 * Lazily loads and initializes the browser Sentry SDK from the server-injected APP_CONFIG when a DSN is configured.
 * Self-hosted and local environments without a DSN never download the Sentry SDK.
 */
export function initSentry() {
  const { sentryDsn: dsn, sentryEnvironment, sentryRelease } = readAppConfig();
  if (!dsn) return;

  const pending = loadSentry();
  if (!pending) return;
  void pending.then((Sentry) => {
    Sentry.init({
      dsn,
      environment: sentryEnvironment ?? undefined,
      release: sentryRelease ?? undefined,
      dataCollection: sentryDataCollection,
    });
  });
}
