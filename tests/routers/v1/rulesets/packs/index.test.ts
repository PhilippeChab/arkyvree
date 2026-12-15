import { describe, expect, test } from "bun:test";

import { createKeyedApi, expectOk } from "@/tests/support/api.ts";
import { createTestUser } from "@/tests/support/users.ts";
import { createFork, findSeededBase } from "@/tests/support/v1.ts";

describe("v1 ruleset packs", () => {
  test("exports a ruleset pack, previews it, and imports it into a new draft ruleset", async () => {
    const { user } = await createTestUser();
    const { api } = await createKeyedApi(user.id);
    const { api: readOnlyApi } = await createKeyedApi(user.id, { readOnly: true });

    const base = await findSeededBase();
    const fork = await createFork(user.id, base.id);
    const pack = await expectOk(readOnlyApi.v1.rulesets[":id"].pack.$get({ param: { id: fork.id } }));
    expect(pack.schemaVersion).toBe(1);
    expect(pack.name).toBe(fork.name);

    const preview = await expectOk(readOnlyApi.v1.rulesets.packs.preview.$post({ json: { pack } }));
    expect(preview.warnings).toEqual([]);
    expect(preview.baseRuleset.baseRules).toBe(pack.baseRules);

    const imported = await expectOk(
      api.v1.rulesets.packs.import.$post({
        json: { name: "V1 Imported Pack Copy", pack, private: true },
      }),
    );
    expect(imported.ruleset.name).toBe("V1 Imported Pack Copy");
    expect(imported.ruleset.status).toBe("Draft");
    expect(imported.warnings).toEqual([]);

    const updatePreview = await expectOk(
      readOnlyApi.v1.rulesets[":id"].pack.preview.$post({
        json: { pack },
        param: { id: imported.ruleset.id },
      }),
    );
    expect(updatePreview.packIdMatches).toBe(true);
    expect(updatePreview.warnings).toEqual([]);

    const updated = await expectOk(
      api.v1.rulesets[":id"].pack.$put({
        json: { pack },
        param: { id: imported.ruleset.id },
      }),
    );
    expect(updated.ruleset.id).toBe(imported.ruleset.id);
    expect(updated.warnings).toEqual([]);
  });
});
