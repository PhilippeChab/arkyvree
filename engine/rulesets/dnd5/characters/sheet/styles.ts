import { StyleSheet } from "@react-pdf/renderer";

import { BASE_SHEET_STYLES } from "@/engine/core/sheet/index.ts";

export const styles = StyleSheet.create({
  ...BASE_SHEET_STYLES,
  skillAbility: {
    ...BASE_SHEET_STYLES.skillAbility,
    width: "15%",
  },
  skillCell: {
    ...BASE_SHEET_STYLES.skillCell,
    width: "15%",
  },
});
