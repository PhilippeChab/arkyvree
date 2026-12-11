import { alpha, Button, CssBaseline, Stack, ThemeProvider, Typography } from "@mui/material";
import { Component, type ErrorInfo, type ReactNode } from "react";

import { isChunkLoadError, reloadForStaleChunks } from "@/client/src/lib/chunkReload.ts";
import { captureException } from "@/client/src/lib/sentry.ts";
import { ERROR_THEME } from "@/client/src/theme/errorTheme.ts";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Renders inside the existing app shell (preserving navigation) instead of taking over the whole viewport. */
  inline?: boolean;
  /** Clears a captured error when this key changes (e.g. route pathname) without remounting healthy children. */
  resetKey?: string;
}

/** Whether the app failed to render, and whether it failed loading a chunk a new version replaced. */
interface ErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
  prevResetKey?: string;
}

/**
 * The app's render-error page, around the whole app (`App.tsx`), in `ERROR_THEME`: outside its providers, it renders
 * in its own theme. A chunk a new version replaced reloads the page instead.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, isChunkError: false, prevResetKey: props.resetKey };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, isChunkError: isChunkLoadError(error) };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey)
      return { hasError: false, isChunkError: false, prevResetKey: props.resetKey };
    return null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    if (this.state.isChunkError) {
      reloadForStaleChunks();
      return;
    }
    // React logs it (its default onCaughtError); Sentry gets its component stack too
    captureException(error, { componentStack: info.componentStack });
  }

  override render() {
    if (this.state.isChunkError) {
      return (
        <ThemeProvider theme={ERROR_THEME}>
          <CssBaseline enableColorScheme />
          <Stack
            direction="row"
            sx={{
              alignItems: "center",
              justifyContent: "center",
              minHeight: this.props.inline ? "50vh" : "100vh",
              bgcolor: "background.default",
              color: "text.secondary",
            }}
          >
            <Typography variant="body1">Updating — please refresh if this persists.</Typography>
          </Stack>
        </ThemeProvider>
      );
    }

    if (this.state.hasError) {
      const content = (
        <Stack
          spacing={3}
          sx={{
            alignItems: "center",
            justifyContent: "center",
            minHeight: this.props.inline ? "50vh" : "100vh",
            p: 4,
            textAlign: "center",
            bgcolor: "background.default",
          }}
        >
          <Typography variant="h4" component="h1" sx={{ color: "primary.main" }}>
            A Critical Failure
          </Typography>
          <Stack spacing={4} sx={{ alignItems: "center" }}>
            <Typography variant="body1" sx={{ color: "text.secondary", maxWidth: 420, lineHeight: 1.7 }}>
              You rolled a natural 1.
              <br />
              Something broke unexpectedly.
            </Typography>
            <Stack direction="row" spacing={2}>
              <Button
                variant="outlined"
                onClick={() => window.location.reload()}
                sx={{
                  color: "primary.main",
                  borderColor: "primary.main",
                  "&:hover": {
                    borderColor: "primary.light",
                    bgcolor: (theme) => alpha(theme.palette.primary.main, 0.08),
                  },
                }}
              >
                Reload Page
              </Button>
              {/* A link, which loads the app afresh: the router is the app's, which failed */}
              <Button
                variant="contained"
                href="/"
                sx={{
                  bgcolor: "primary.main",
                  color: "background.default",
                  fontWeight: 600,
                  "&:hover": { bgcolor: "primary.light" },
                }}
              >
                Return to Camp
              </Button>
            </Stack>
          </Stack>
        </Stack>
      );

      if (this.props.inline) return content;

      return (
        <ThemeProvider theme={ERROR_THEME}>
          <CssBaseline enableColorScheme />
          {content}
        </ThemeProvider>
      );
    }

    return this.props.children;
  }
}
