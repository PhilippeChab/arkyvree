import { Box, Stack } from "@mui/material";
import { Suspense, useEffect, useRef } from "react";
import { Outlet, useBlocker, useLocation } from "react-router-dom";

import { ConfirmDialog, LoadError, PageLoader } from "@/client/src/components/common/index.ts";
import { useLatest, useRules } from "@/client/src/hooks/index.ts";
import { keepsScroll } from "@/client/src/lib/keptScroll.ts";
import { useDirtyFormsStore } from "@/client/src/stores/dirtyFormsStore.ts";
import { DURATION } from "@/client/src/theme/animations.ts";
import { TOOLBAR_HEIGHT } from "@/client/src/theme/appTheme.ts";
import { pastInset, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT } from "@/client/src/theme/safeArea.ts";

import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Footer } from "./Footer.tsx";

interface AppMainProps {
  /** Width of a permanent side rail to keep clear; an expanded drawer still overlays the page. */
  railWidth?: number;
}

/** The app's page width, every page's. */
const PAGE_WIDTH = 1200;

/** The most room a scrollbar takes of a side, where it takes any. */
const SCROLLBAR_ROOM = 17;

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
  const blocker = useBlocker(
    ({ currentLocation, historyAction, nextLocation }) =>
      useDirtyFormsStore.getState().inlineCount > 0 &&
      historyAction !== "REPLACE" &&
      currentLocation.pathname !== nextLocation.pathname,
  );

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
      sx={[
        {
          position: "fixed",
          // Right under the fixed app bar, and down to the screen's foot, painting under the system's edges
          top: TOOLBAR_HEIGHT,
          left: railWidth ? pastInset(`${railWidth}px`, SAFE_LEFT) : 0,
          right: 0,
          bottom: 0,
          // Its page keeps clear of them (`theme/safeArea.ts`): a rail keeps the notch's side
          pl: railWidth ? 0 : SAFE_LEFT,
          pr: SAFE_RIGHT,
          pb: SAFE_BOTTOM,
          bgcolor: "background.default",
          overflow: "auto",
          scrollbarGutter: "stable",
          alignItems: "center",
          "@media print": {
            position: "static",
            inset: "auto",
            overflow: "visible",
            height: "auto",
            p: 0,
          },
        },
        // Beside a rail, on a window wide enough for the page, as much again as the rail and a scrollbar's room on
        // both sides: its right keeps clear as much as the rail takes of its left, and its scrollbar's room is kept on
        // both sides, so the page stands centered on the window, under the app bar's name
        railWidth > 0 && {
          [`@media (min-width: ${PAGE_WIDTH + 2 * (railWidth + SCROLLBAR_ROOM)}px)`]: {
            pr: pastInset(`${railWidth}px`, SAFE_RIGHT),
            scrollbarGutter: "stable both-edges",
          },
        },
      ]}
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
      <ConfirmDialog
        open={blocker.state === "blocked"}
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Unsaved Changes"
        message="Are you sure you want to leave this page? Your unsaved changes will be lost."
        confirmLabel="Leave Page"
        intent="destructive"
        pending={false}
      />
    </Stack>
  );
}
