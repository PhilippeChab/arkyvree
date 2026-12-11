import type { Db } from "@/drizzle/database.ts";
import type { CharacterInput, CharacterRows } from "@/engine/index.ts";
import { runReads } from "@/server/database/index.ts";
import {
  CharacterAdvancements,
  CharacterInventory,
  CharacterLinks,
  Characters,
  Modifiers,
  NameBindings,
  Picks,
  Requirements,
  Visibility,
} from "@/server/repositories/index.ts";
import type { Character } from "@/shared/relations.ts";

/**
 * The character's own rows (`CharacterRows`), read as stored through `database`: its links of each role it holds many
 * of, its inventory, its advancements and their picks by step (each role and step its base rules' module declares), and
 * the modifiers set on the character, then their requirements.
 */
async function readCharacterRows(database: Db, character: Character): Promise<CharacterRows> {
  const { baseRules, id: characterId } = character;
  const [links, inventory, advancements, modifiers] = await runReads(database, [
    () => CharacterLinks.findPerRole(database, baseRules, { characterId }),
    () => CharacterInventory.findMany(database, { characterId }),
    () => CharacterAdvancements.findMany(database, { characterId }),
    () => Modifiers.findMany(database, { sourceIds: [characterId] }),
  ]);
  const [picks, requirements] = await runReads(database, [
    () => Picks.findPerStep(database, baseRules, { advancementIds: advancements.map(({ id }) => id) }),
    () => Requirements.findMany(database, { entityIds: modifiers.map((modifier) => modifier.id) }),
  ]);
  const bindings = await NameBindings.findMany(database, {
    modifierIds: modifiers.map((modifier) => modifier.id),
    requirementIds: requirements.map((requirement) => requirement.id),
  });
  return { links, inventory, advancements, picks, modifiers, requirements, bindings };
}

/**
 * A character's row and its rows, read in its ruleset's scope: what the engine builds it from. A child's comes with its
 * parent's, archived too, whose sheet the child's derives from.
 */
export async function readCharacterInput(database: Db, record: Character): Promise<CharacterInput> {
  const rows = await readCharacterRows(database, record);
  if (!record.parentCharacterId) return { record, rows };
  const parent = await Characters.findOne(database, { id: record.parentCharacterId }, Visibility.All);
  if (!parent) throw new Error(`A child's parent not found: ${record.parentCharacterId}`);
  return { parent: await readCharacterInput(database, parent), record, rows };
}

/**
 * A character's children (3.5's bonded creatures), each with its rows and its parent's (`parent`), read in the parent's
 * ruleset's scope: those `visibility` shows (a sheet shows an archived parent's, which are archived with it).
 */
export async function readChildInputs(
  database: Db,
  parent: CharacterInput,
  visibility: Visibility = Visibility.UnarchivedOnly,
): Promise<CharacterInput[]> {
  const children = await Characters.findMany(database, { parentCharacterId: parent.record.id }, visibility);
  return await runReads(
    database,
    children.map((record) => async () => ({ parent, record, rows: await readCharacterRows(database, record) })),
  );
}
