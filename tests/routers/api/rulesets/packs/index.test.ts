import { describe, expect, test } from "bun:test";

import { db } from "@/server/database/index.ts";
import { Sessions } from "@/server/repositories/index.ts";
import { application } from "@/server/routers/application.ts";
import { createSignedInUser, expectOk, expectStatus, guestApi } from "@/tests/support/api.ts";
import { createFork, findSeededBase } from "@/tests/support/v1.ts";

describe("/api/rulesets packs router", () => {
  test("exports, previews, imports, and updates a pack through cookie-authenticated /api routes", async () => {
    const { api, user } = await createSignedInUser();
    const base = await findSeededBase();
    const fork = await createFork(user.id, base.id);

    const pack = await expectOk(api.api.rulesets[":id"].pack.$get({ param: { id: fork.id } }));
    expect(pack.schemaVersion).toBe(1);
    expect(pack.packId).toBe(fork.id);

    const preview = await expectOk(api.api.rulesets.packs.preview.$post({ json: { pack } }));
    expect(preview.matchingRulesets).toEqual([{ id: fork.id, name: fork.name, status: "Draft" }]);

    const imported = await expectOk(
      api.api.rulesets.packs.import.$post({
        json: { name: "API Imported Pack Copy", pack, private: true },
      }),
    );
    expect(imported.ruleset.name).toBe("API Imported Pack Copy");

    const updatePreview = await expectOk(
      api.api.rulesets[":id"].pack.preview.$post({
        json: { pack },
        param: { id: imported.ruleset.id },
      }),
    );
    expect(updatePreview.packIdMatches).toBe(true);

    const updated = await expectOk(
      api.api.rulesets[":id"].pack.$put({
        json: { pack },
        param: { id: imported.ruleset.id },
      }),
    );
    expect(updated.ruleset.id).toBe(imported.ruleset.id);
  });

  test("refuses guests on all pack routes and rejects malformed pack payloads with 400", async () => {
    const { api, user } = await createSignedInUser();
    const base = await findSeededBase();
    const fork = await createFork(user.id, base.id);
    const validPack = await expectOk(api.api.rulesets[":id"].pack.$get({ param: { id: fork.id } }));

    await expectStatus(guestApi.api.rulesets[":id"].pack.$get({ param: { id: fork.id } }), 401);
    await expectStatus(guestApi.api.rulesets.packs.preview.$post({ json: { pack: validPack } }), 401);

    const [sessionRow] = await Sessions.create(db, { userId: user.id });
    const headers = { "Content-Type": "application/json", cookie: `session-id=${sessionRow.id}` };

    const badPayloads = [
      { ...validPack, schemaVersion: 99 },
      { ...validPack, packId: "not-a-uuid" },
      {
        ...validPack,
        entities: [
          {
            action: "create",
            description: null,
            entityType: "feats",
            fields: {},
            links: [],
            modifiers: [{ operator: "bogus", target: "abilities.strength.misc", value: "2", valueType: "number" }],
            name: "Bad Mod Op",
            owned: [],
            requirements: [],
          },
        ],
      },
      {
        ...validPack,
        entities: [
          {
            action: "create",
            description: null,
            entityType: "feats",
            fields: {},
            links: [],
            modifiers: [],
            name: "Bad Req Shape",
            owned: [],
            requirements: [
              {
                chainingOperator: "and",
                level: "1",
                operator: "equal",
                target: "abilities.strength.base",
                value: "13",
                valueType: "number",
              },
            ],
          },
        ],
      },
      {
        ...validPack,
        entities: [
          {
            action: "create",
            description: null,
            entityType: "feats",
            fields: {},
            links: [],
            modifiers: [],
            name: "Dup Req Level",
            owned: [],
            requirements: [
              {
                chainingOperator: null,
                level: "1",
                operator: "greater_than_or_equal",
                target: "abilities.strength.base",
                value: "13",
                valueType: "number",
              },
              {
                chainingOperator: null,
                level: "1",
                operator: "greater_than_or_equal",
                target: "abilities.dexterity.base",
                value: "13",
                valueType: "number",
              },
            ],
          },
        ],
      },
    ];

    for (const badPack of badPayloads) {
      const response = await application.request("/api/rulesets/packs/preview", {
        body: JSON.stringify({ pack: badPack }),
        headers,
        method: "POST",
      });
      await expectStatus(response, 400);
    }
  });
});
