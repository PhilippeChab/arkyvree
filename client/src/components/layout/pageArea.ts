import { pastInset, SAFE_LEFT, SAFE_RIGHT } from "@/client/src/theme/safeArea.ts";

/**
 * The area a page stands centered in, as `sx`: beside a rail (`railWidth`, none on a phone), clear of the screen's
 * edges (`theme/safeArea.ts`: a rail keeps the notch's side), and a scrollbar's room kept on its right, which a box that
 * doesn't scroll keeps too when it hides its overflow. `AppMain` is it, and what floats over its page
 * (`SignedInAsBanner`) is centered in it.
 */
export function pageArea(railWidth: number) {
  return {
    left: railWidth ? pastInset(`${railWidth}px`, SAFE_LEFT) : 0,
    right: 0,
    pl: railWidth ? 0 : SAFE_LEFT,
    pr: SAFE_RIGHT,
    scrollbarGutter: "stable",
  };
}
