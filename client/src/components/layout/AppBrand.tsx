import { Box } from "@mui/material";

import { APP_NAME } from "@/client/src/lib/brand.ts";
import { BRAND_LOGO_SIZE } from "@/client/src/theme/appTheme.ts";

/** Logo and wordmark shown in the app bar. */
export function AppBrand() {
  return (
    <>
      <Box
        component="img"
        src="/pwa-192x192.png"
        alt=""
        // Its side, then the gap to the wordmark
        sx={{
          boxSizing: "content-box",
          width: BRAND_LOGO_SIZE,
          height: BRAND_LOGO_SIZE,
          pr: 1,
          verticalAlign: "middle",
        }}
      />
      {APP_NAME}
    </>
  );
}
