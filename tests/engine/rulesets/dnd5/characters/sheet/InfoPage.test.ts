import { describe, expect, test } from "bun:test";

import CharacterResponse from "@/engine/rulesets/dnd5/characters/description/CharacterResponse.ts";
import InfoPage from "@/engine/rulesets/dnd5/characters/sheet/InfoPage.tsx";
import { EntitiesService } from "@/server/services/rulesets/entities/index.ts";
import { RulesetsService } from "@/server/services/rulesets/index.ts";
import { buildCharacter, createDnd5Character } from "@/tests/support/dnd5/characters.ts";
import { getDnd5SeedCtx } from "@/tests/support/dnd5/seed.ts";
import { textOf } from "@/tests/support/printedPages.ts";
import { findSeededCharacter, uniqueId } from "@/tests/support/seed.ts";
import { makeSession } from "@/tests/support/users.ts";

const session = makeSession();

/** A character's first page's text (`characterId`'s), as its printed sheet prints it. */
async function printedText(characterId: string) {
  return textOf(InfoPage({ sheet: CharacterResponse.buildSheet(await buildCharacter(characterId)) }));
}

describe("InfoPage", () => {
  test("prints each saving throw as narrow as an ability score: its ability's abbreviation, a proficient one marked, its total, and its ability / proficiency / misc", async () => {
    const text = await printedText((await findSeededCharacter("Thordin Ashbeard")).id);
    const at = text.indexOf("Saving Throws");
    // A Cleric's: proficient in Wisdom and Charisma saves
    expect(text.slice(at + 1, at + 1 + 6 * 3)).toEqual([
      ...["STR", "+2", "+2 / +0 / +0"],
      ...["DEX", "+0", "+0 / +0 / +0"],
      ...["CON", "+1", "+1 / +0 / +0"],
      ...["INT", "-1", "-1 / +0 / +0"],
      ...["WIS *", "+5", "+3 / +2 / +0"],
      ...["CHA *", "+3", "+1 / +2 / +0"],
    ]);
  });

  test("labels a save by the ability its rules link it to, one named otherwise with its name under it", async () => {
    const ctx = await getDnd5SeedCtx();
    const fork = await RulesetsService.forkRuleset(session, ctx.rulesetId, {
      name: `Fork ${uniqueId()}`,
      private: true,
    });
    const { items } = await EntitiesService.getEntities(
      session,
      fork.id,
      "saves",
      { search: "Constitution" },
      { page: 1, limit: 10 },
    );
    await EntitiesService.updateEntity(session, fork.id, "saves", items[0]!.id, {
      name: "Fortitude",
      links: { keyAbility: ctx.abilityMap["Constitution"] },
    });
    const character = await createDnd5Character(session, { rulesetId: fork.id });

    const text = await printedText(character.id);
    const at = text.indexOf("Saving Throws");
    // Its abbreviation, its own name under it, its total, and its parts
    expect(text.slice(at + 1, at + 1 + 6 * 3 + 1)).toEqual([
      ...["STR", "+0", "+0 / +0 / +0"],
      ...["DEX", "+0", "+0 / +0 / +0"],
      ...["CON", "Fortitude", "+0", "+0 / +0 / +0"],
      ...["INT", "+0", "+0 / +0 / +0"],
      ...["WIS", "+0", "+0 / +0 / +0"],
      ...["CHA", "+0", "+0 / +0 / +0"],
    ]);
  });
});
