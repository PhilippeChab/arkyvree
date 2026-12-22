import { Button, Stack, Typography } from "@mui/material";
import { useMutation } from "@tanstack/react-query";
import { parseResponse } from "hono/client";
import { useNavigate } from "react-router-dom";

import { DiceSpinner } from "@/client/src/components/common/index.ts";
import { useSnackbar } from "@/client/src/contexts/useSnackbar.ts";
import { rpc } from "@/client/src/services/rpc.ts";
import { useAuthStore } from "@/client/src/stores/authStore.ts";
import { TOOLBAR_HEIGHT } from "@/client/src/theme/appTheme.ts";

import { pageArea } from "./AppMain.tsx";

interface SignedInAsBannerProps {
  /** The width of the side rail the page keeps clear of (`AppMain`'s), which the bar is centered beside: none on a phone. */
  railWidth?: number;
}

/**
 * The bar that floats under the app bar while an admin is signed in as another account (Sign In As): whose account it
 * is, and the way back to the admin's own, which takes them back to the Admin page. Nothing otherwise. It's centered
 * over the page, which keeps clear of a side rail (`railWidth`), as the page's own content is.
 */
export function SignedInAsBanner({ railWidth = 0 }: SignedInAsBannerProps) {
  const user = useAuthStore((s) => s.user);
  const startSession = useAuthStore((s) => s.startSession);
  const navigate = useNavigate();
  const snackbar = useSnackbar();

  // Back as the admin: the store takes them, which clears the cache (`createQueryClient`)
  const backMutation = useMutation({
    mutationFn: () => parseResponse(rpc.auth["back-to-own-account"].$post()),
    onSuccess: (admin) => {
      startSession(admin);
      void navigate("/admin");
    },
    onError: (error) => snackbar.error(error, "Failed to go back to your account"),
  });

  if (!user?.signedInBy) return null;

  return (
    // The page's area (`pageArea`), so the bar stands centered over the page at every width, which only the bar takes
    // clicks in: its overflow hidden so it keeps the page's scrollbar room, with room above and below for its shadow
    <Stack
      direction="row"
      sx={[
        {
          position: "fixed",
          top: { xs: TOOLBAR_HEIGHT.xs - 8, sm: TOOLBAR_HEIGHT.sm - 8 },
          zIndex: (theme) => theme.zIndex.drawer + 2,
          justifyContent: "center",
          py: 2,
          overflow: "hidden",
          pointerEvents: "none",
          "@media print": { display: "none" },
        },
        ...pageArea(railWidth),
      ]}
    >
      <Stack
        component="aside"
        aria-label="Signed In as Another Account"
        direction="row"
        spacing={2}
        sx={{
          pointerEvents: "auto",
          width: "max-content",
          maxWidth: "calc(100% - 32px)",
          alignItems: "center",
          px: 2,
          py: 1,
          borderRadius: 1,
          borderLeft: 4,
          borderColor: "warning.main",
          boxShadow: 6,
          bgcolor: "grey.900",
          color: "common.white",
        }}
      >
        <Typography variant="body2">
          Signed in as <strong>{user.username ?? user.emailAddress}</strong>
        </Typography>
        <Button
          size="small"
          variant="outlined"
          disabled={backMutation.isPending}
          onClick={() => backMutation.mutate()}
          sx={{ flexShrink: 0, color: "common.white", borderColor: "common.white" }}
        >
          <DiceSpinner size="small" loading={backMutation.isPending}>
            Back to My Account
          </DiceSpinner>
        </Button>
      </Stack>
    </Stack>
  );
}
