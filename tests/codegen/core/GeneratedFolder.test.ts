import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { GeneratedFolder } from "@/codegen/core/GeneratedFolder.ts";
import { code, filesOf } from "@/tests/support/generatedFiles.ts";

/**
 * How long a test whose generation succeeds may take: it formats the copy with oxlint and oxfmt, two processes a loaded
 * runner starts slowly.
 */
const FORMATTING = 60_000;

describe("A generation", () => {
  test(
    "leaves its folder as it was when a generation fails or throws, and replaces it when one succeeds",
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "generation-"));
      const folder = join(parent, "generated");
      const contentOf = (file: string) => readFileSync(join(folder, file), "utf8");
      try {
        mkdirSync(folder);
        writeFileSync(join(folder, "index.ts"), code("before"));
        const halfWrite = (copy: string) => {
          writeFileSync(join(copy, "index.ts"), code("half"));
          writeFileSync(join(copy, "items.ts"), code("half"));
        };

        expect(
          await GeneratedFolder.generateAtomically(folder, (copy) => {
            halfWrite(copy);
            return ["a reference failed"];
          }),
        ).toEqual(["a reference failed"]);
        await expect(
          GeneratedFolder.generateAtomically(folder, (copy) => {
            halfWrite(copy);
            throw new Error("the generator broke");
          }),
        ).rejects.toThrow("the generator broke");
        expect(filesOf(folder)).toEqual(["index.ts"]);
        expect(contentOf("index.ts")).toBe(code("before"));
        expect(readdirSync(parent)).toEqual(["generated"]);

        expect(
          await GeneratedFolder.generateAtomically(folder, (copy) => {
            writeFileSync(join(copy, "index.ts"), code("after"));
            return [];
          }),
        ).toEqual([]);
        expect(contentOf("index.ts")).toBe(code("after"));
        expect(readdirSync(parent)).toEqual(["generated"]);
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    },
    FORMATTING,
  );

  test(
    "drops the files a generation removes, and recovers what a killed run left",
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "generation-"));
      const folder = join(parent, "generated");
      try {
        // Killed mid-swap: the tree only as the previous one, and a stale copy
        mkdirSync(`${folder}.previous`);
        writeFileSync(join(`${folder}.previous`, "index.ts"), code("before"));
        writeFileSync(join(`${folder}.previous`, "domainPerks.ts"), code("stale"));
        mkdirSync(`${folder}.next`);
        writeFileSync(join(`${folder}.next`, "junk.ts"), code("junk"));

        expect(
          await GeneratedFolder.generateAtomically(folder, (copy) => {
            rmSync(join(copy, "domainPerks.ts"));
            return [];
          }),
        ).toEqual([]);
        expect(filesOf(folder)).toEqual(["index.ts"]);
        expect(readFileSync(join(folder, "index.ts"), "utf8")).toBe(code("before"));
        expect(readdirSync(parent)).toEqual(["generated"]);
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    },
    FORMATTING,
  );

  test(
    "puts the folder back when the swap fails",
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "generation-"));
      const folder = join(parent, "generated");
      try {
        mkdirSync(folder);
        writeFileSync(join(folder, "index.ts"), code("before"));
        // The copy gone, the second rename of the swap fails
        await expect(
          GeneratedFolder.generateAtomically(folder, (copy) => {
            rmSync(copy, { recursive: true });
            return [];
          }),
        ).rejects.toThrow("ENOENT");
        expect(readFileSync(join(folder, "index.ts"), "utf8")).toBe(code("before"));
        expect(readdirSync(parent)).toEqual(["generated"]);
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    },
    FORMATTING,
  );

  test(
    "refuses a second generation on the same folder while one runs",
    async () => {
      const parent = mkdtempSync(join(tmpdir(), "generation-"));
      const folder = join(parent, "generated");
      try {
        mkdirSync(folder);
        writeFileSync(join(folder, "index.ts"), code("before"));
        // The second one starts while the first holds the folder's lock: its refusal is expected at once, and awaited
        // once the first is done
        let refused: Promise<void> | undefined;
        expect(
          await GeneratedFolder.generateAtomically(folder, (copy) => {
            writeFileSync(join(copy, "index.ts"), code("first"));
            refused = expect(GeneratedFolder.generateAtomically(folder, () => [])).rejects.toThrow(
              "Another generation is running on this folder",
            );
            writeFileSync(join(copy, "items.ts"), code("first"));
            return [];
          }),
        ).toEqual([]);
        await refused;
        expect(filesOf(folder)).toEqual(["index.ts", "items.ts"]);
        expect(readFileSync(join(folder, "index.ts"), "utf8")).toBe(code("first"));
        expect(readdirSync(parent)).toEqual(["generated"]);
      } finally {
        rmSync(parent, { recursive: true, force: true });
      }
    },
    FORMATTING,
  );
});
