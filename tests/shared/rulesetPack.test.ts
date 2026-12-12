import { describe, expect, test } from "bun:test";

import { formatPackFilename, RULESET_PACK_EXTENSION } from "@/shared/rulesetPack.ts";

describe("formatPackFilename", () => {
  test("slugifies ruleset names and appends the pack extension", () => {
    expect(formatPackFilename("My Homebrew Book")).toBe(`my-homebrew-book${RULESET_PACK_EXTENSION}`);
    expect(formatPackFilename("Épée & Sorcellerie (3.5)")).toBe(`epee-sorcellerie-3-5${RULESET_PACK_EXTENSION}`);
    expect(formatPackFilename("   ---   ")).toBe(`ruleset${RULESET_PACK_EXTENSION}`);
  });
});
