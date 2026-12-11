import { describe, expect, test } from "bun:test";

import { formatLogArgs } from "@/server/logFormat.ts";

describe("formatLogArgs", () => {
  test("preserves Error messages, stacks, and nested causes instead of logging {}", () => {
    const root = new Error("root failure");
    const wrapped = new Error("outer failure", { cause: root });
    const formatted = formatLogArgs(["[test]", wrapped]);
    expect(formatted).toContain("[test]");
    expect(formatted).toContain("outer failure");
    expect(formatted).toContain("root failure");
    expect(formatted).not.toContain("{}");
  });

  test("formats circular objects and BigInt values without throwing", () => {
    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;
    expect(() => formatLogArgs(["circular:", circular, 42n])).not.toThrow();
    expect(formatLogArgs(["num:", 42n])).toBe("num: 42n");
  });
});
