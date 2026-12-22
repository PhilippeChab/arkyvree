import { Box, Stack } from "@mui/material";
import { Suspense, useEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";

import { LoadError, PageLoader } from "@/client/src/components/common/index.ts";
import { useLatest, useRules } from "@/client/src/hooks/index.ts";
import { keepsScroll } from "@/client/src/lib/keptScroll.ts";
import { DURATION } from "@/client/src/theme/animations.ts";
import { TOOLBAR_HEIGHT } from "@/client/src/theme/appTheme.ts";
import { SAFE_BOTTOM } from "@/client/src/theme/safeArea.ts";

import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Footer } from "./Footer.tsx";
import { pageArea } from "./pageArea.ts";

interface AppMainProps {
  /** Width of a permanent side rail to keep clear; an expanded drawer still overlays the page. */
  railWidth?: number;
}

/** The app's page width, every page's. */
const PAGE_WIDTH = 1200;

/**
 * Scrolling page area of the app shells: sits under the app bar, centers the
 * routed page with the footer below, and eases back to the top on navigation
 * (but for a page moving itself to another address, which keeps its scroll:
 * `keepsScroll`).
 * Its pages wait for the rules every ruleset's pages read (their words, their
 * forms' fields, their tabs), which load once and are kept: should they fail,
 * it says so with a retry in place of the page, which never shows without them.
 */
export function AppMain({ railWidth = 0 }: AppMainProps) {
  const mainRef = useRef<HTMLDivElement>(null);
  const { pathname, state } = useLocation();
  // Read as the address changes, not a reason to scroll of its own: the state changes under one address too
  const keepScroll = useLatest(keepsScroll(state));
  const { all: rules, error: rulesError, isPending, retry: retryRules, retrying } = useRules();
  // The rules load, or load again after a failure, which its Retry asked
  const rulesPending = isPending || (!rules && retrying);

  useEffect(() => {
    const el = mainRef.current;
    if (!el || el.scrollTop === 0 || keepScroll.current) return;

    const start = el.scrollTop;
    const startTime = performance.now();
    let frame: number;

    const step = (now: number) => {
      const progress = Math.min((now - startTime) / DURATION.normal, 1);
      el.scrollTop = start * Math.pow(1 - progress, 3);
      if (progress < 1) frame = requestAnimationFrame(step);
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [pathname, keepScroll]);

  return (
    <Stack
      ref={mainRef}
      component="main"
      id="main-content"
      tabIndex={-1}
      sx={{
        position: "fixed",
        // Right under the fixed app bar, and down to the screen's foot, painting under the system's edges
        top: TOOLBAR_HEIGHT,
        bottom: 0,
        // Beside the rail, its page centered there at every width (`pageArea`)
        ...pageArea(railWidth),
        pb: SAFE_BOTTOM,
        bgcolor: "background.default",
        overflow: "auto",
        alignItems: "center",
        "@media print": {
          position: "static",
          inset: "auto",
          overflow: "visible",
          height: "auto",
          p: 0,
        },
      }}
    >
      <Stack spacing={2} sx={{ flex: 1, width: "100%", alignItems: "center" }}>
        {/* The app's page width, every page's: each brings its own gutter (its Container, whose own width is this) */}
        <Box sx={{ width: "100%", maxWidth: PAGE_WIDTH, flex: 1 }}>
          {rulesPending ? (
            <PageLoader />
          ) : !rules ? (
            // The page's own gutter, which its Container brings
            <Box sx={{ px: { xs: 2, sm: 3 }, py: 4 }}>
              <LoadError what="Rules" error={rulesError} onRetry={retryRules} />
            </Box>
          ) : (
            <ErrorBoundary resetKey={pathname} inline>
              <Suspense fallback={<PageLoader />}>
                <Outlet />
              </Suspense>
            </ErrorBoundary>
          )}
        </Box>
        <Footer />
      </Stack>
    </Stack>
  );
}
