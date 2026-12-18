/**
 * A character as v1 answers it: a card in a page of them, its sheet, the parts its edits change (its inventory, its own
 * modifiers, its links of a role) and its advancements' plans.
 */

import { z } from "zod";

import { planSteps } from "@/server/routers/v1/validation.ts";

import { buildPageSchema, v1Id, v1Named } from "./references.ts";

/** How many of a pool's picks are allowed, spent and left. */
const v1Room = z.strictObject({ allowed: z.number(), available: z.number(), spent: z.number() });

/** An issue the rules find with a character. */
const v1RulesIssue = z
  .strictObject({
    category: z.string().meta({
      description: "What the issue is about, as the rules name it",
    }),
    entityId: z.string().optional(),
    entityName: z.string().optional(),
    entityType: z.string().optional(),
    message: z.string(),
    requirementTree: z.string().optional().meta({ description: "The requirements unmet, when it's about them" }),
    tier: z.number().optional(),
  })
  .meta({ description: "Something the rules find wrong with a character", id: "RulesIssue" });

/** A section of a character's sheet, as the app shows it. */
const v1SheetSection = z
  .looseObject({
    key: z.string(),
    kind: z
      .enum(["entries", "fields", "inventory", "pools", "scores", "stats", "table"])
      .meta({ description: "How it lays its values out, which its other keys follow" }),
    title: z.string(),
  })
  .meta({
    description:
      "A section of the sheet, as the engine describes it for the app: its values (`fields`, `scores`, `stats`, a " +
      "`table`'s rows, `entries`, `pools`, an inventory's `rows`) with the words the app shows them by",
    id: "SheetSection",
  });

/** A plan's answer to each step, by its mechanic. */
const v1StepAnswer = z.discriminatedUnion("mechanic", [
  z.strictObject({
    advancements: z.array(z.number()),
    amount: z.number(),
    chosen: z.boolean(),
    mechanic: z.literal("choose"),
    options: z.array(
      z.strictObject({ abbreviation: z.string(), id: v1Id, modifier: z.number(), name: z.string(), score: z.number() }),
    ),
  }),
  z.strictObject({
    fitted: z.record(z.string(), z.array(z.string())),
    granted: z.array(
      z.strictObject({ description: z.string().nullable(), free: z.boolean(), id: v1Id, name: z.string() }),
    ),
    grouped: z.boolean(),
    mechanic: z.literal("pick"),
    next: z.record(z.string(), z.record(z.string(), z.number())),
    picked: z.record(
      z.string(),
      z.array(
        z.strictObject({ description: z.string().nullable(), id: v1Id, name: z.string(), tier: z.string().optional() }),
      ),
    ),
    pools: z.record(
      z.string(),
      v1Room.extend({
        id: v1Id,
        name: z.string(),
        optional: z.boolean(),
        tiers: z.record(z.string(), v1Room).optional(),
      }),
    ),
  }),
  z.strictObject({ mechanic: z.literal("plan") }),
  z.strictObject({
    budget: z.number(),
    mechanic: z.literal("spend"),
    perAdvancement: z.array(z.number()),
    rows: z.array(
      z.strictObject({
        current: z.number(),
        description: z.string().nullable(),
        favored: z.boolean(),
        group: z.string().nullable(),
        id: v1Id,
        maxPoints: z.number(),
        name: z.string(),
        points: z.number(),
        shortName: z.string(),
        step: z.number(),
        value: z.number(),
        valuesByPoints: z.array(z.number()),
      }),
    ),
  }),
  z.strictObject({
    advancements: z.array(z.strictObject({ average: z.number(), max: z.number(), min: z.number(), roll: z.string() })),
    mechanic: z.literal("value"),
  }),
]);

/** An option a step offers: an entity, eligible or not. */
const v1StepOption = z.strictObject({
  description: z.string().nullable(),
  eligible: z.boolean(),
  id: v1Id,
  name: z.string(),
  requirementTree: z.string().optional().meta({ description: "What it requires, when the character doesn't meet it" }),
  track: z
    .strictObject({ left: z.number(), positions: z.array(z.number()) })
    .optional()
    .meta({
      description:
        "A `plan` step's track: how many advancements the character has left, and the positions it takes next, in " +
        "the order a plan takes them",
    }),
});

/** A group of a step's options. */
const v1StepOptionGroup = z.strictObject({
  count: z.number(),
  description: z.string().nullable(),
  eligible: z.boolean(),
  group: z.string().nullable(),
  id: v1Id,
  name: z.string(),
  requirementTree: z.string().optional(),
});

/** A track a character advances on, with its advancements on it, in their order. */
const v1Track = z
  .strictObject({
    advancements: z
      .array(
        z.strictObject({
          id: v1Id,
          label: z.string().meta({ description: "Its place on the track, as its sheet names it" }),
        }),
      )
      .meta({ description: "Its advancements on the track, the first first" }),
    entityType: z.string().meta({ description: "The kind of entity it is, one of the `kinds` `GET /v1/rules` lists" }),
    id: v1Id,
    label: z.string().meta({ description: "Its name at its position, as its sheet's header shows it" }),
    name: z.string(),
  })
  .meta({ description: "A track a character advances on, with its advancements", id: "CharacterTrack" });

/** An advancement plan: each step's payload, by its name, and the advancement it edits, when it edits one. */
export const v1AdvancementPlan = z
  .strictObject({
    editedAdvancementId: v1Id.optional().meta({ description: "The advancement it edits, when it edits one" }),
    steps: planSteps.meta({ description: "Each step's payload, by its name, in its mechanic's shape" }),
  })
  .meta({ description: "An advancement plan: each step's payload by its name", id: "AdvancementPlan" });

/** What an advancement plan comes to: the advancements it adds, and each step's answer. */
export const v1AdvancementPlanAnswer = z
  .strictObject({
    advancements: z.array(
      z.strictObject({
        entryId: v1Id.meta({
          description: "The entry it takes at its position on its track: no saved advancement's id",
        }),
        position: z.number(),
        track: v1Named,
      }),
    ),
    steps: z.record(z.string(), v1StepAnswer).meta({ description: "Each step's answer, by its name" }),
  })
  .meta({
    description: "What an advancement plan comes to: its advancements, and each step's answer",
    id: "AdvancementPlanAnswer",
  });

/** An advancement's steps, as its ruleset lists them. */
export const v1AdvancementSteps = z
  .strictObject({
    steps: z.array(
      z.strictObject({
        kind: z.string().optional().meta({ description: "The entity kind it reads or picks" }),
        label: z.string(),
        mechanic: z
          .enum(["choose", "pick", "plan", "spend", "value"])
          .meta({ description: "How its payload is shaped, in a plan's `steps`" }),
        name: z.string().meta({ description: "Its name, a plan's `steps` key" }),
        pools: z.string().optional().meta({ description: "The kind its picks' pools are of" }),
      }),
    ),
  })
  .meta({
    description: "An advancement's steps, in their order: a plan's payloads are keyed by their names",
    id: "AdvancementSteps",
  });

/** What a character's card shows of it, as its rules describe it: each a chip, partial where it's unknown. */
export const v1CardSummary = z.array(z.strictObject({ label: z.string(), partial: z.boolean() })).meta({
  description: "What its card shows of it, as its rules describe it, each partial where it's unknown or hidden",
});

/** What the key's user may do with a character. */
export const v1CharacterPermissions = z
  .strictObject({
    canArchive: z.boolean().meta({ description: "Whether they may archive it, while it's live" }),
    canEdit: z.boolean(),
    canEditPortrait: z.boolean(),
    canEditRows: z.boolean().meta({
      description:
        "Whether they may edit its advancements, scores, inventory and modifiers: a child character's are its parent's",
    }),
    canExport: z.boolean().meta({
      description:
        "Whether they may export it as a PDF: its own sheet's while they may edit it " +
        "(`POST /v1/characters/{id}/pdf`), a campaign's sheet's from the campaign, its Game Master's too " +
        "(`POST /v1/campaigns/{id}/characters/{characterId}/pdf`)",
    }),
    canHardDelete: z.boolean().meta({ description: "Whether they may delete it for good, once it's archived" }),
    canInviteContributors: z.boolean(),
    canLeave: z.boolean(),
    canManageContributors: z.boolean(),
    canReadContributors: z.boolean(),
    canShare: z.boolean(),
    canUnarchive: z.boolean().meta({ description: "Whether they may unarchive it, once it's archived" }),
  })
  .meta({ description: "What the key's user may do with the character", id: "CharacterPermissions" });

/** A character's sheet. */
export const v1Character = z
  .strictObject({
    archived: z.boolean(),
    id: v1Id,
    kind: z.string().meta({
      description: "Its kind, one of the `characterKinds` `GET /v1/rules` lists",
    }),
    lastAdvancementId: v1Id.nullable().meta({
      description:
        "Its last advancement, none before its first: what an advancement's save and its removal send back, refused " +
        "with a 409 once another has moved it",
    }),
    name: z.string(),
    ownerId: z.string().nullable(),
    parentCharacterId: z.string().nullable().meta({
      description: "The character a child character belongs to, whose editors read and edit it",
    }),
    permissions: v1CharacterPermissions,
    rulesetId: v1Id,
    rulesetName: z.string(),
    sections: z.array(v1SheetSection).meta({ description: "Its sheet's sections, in the order the app shows them" }),
    shareToken: z.string().nullable().meta({
      description:
        "Its share link's token, for its owner and contributors: none while it isn't shared, or for anyone else",
    }),
    tracks: z.array(v1Track).meta({
      description:
        "What it advances on, in its sheet's order, each with its advancements: an advancement's id " +
        "is what `GET …/advancements/{advancementId}/plan` reads and `PUT …/advancements/{advancementId}` edits",
    }),
    updatedAt: z.string(),
    validation: z
      .strictObject({ issues: z.array(v1RulesIssue), valid: z.boolean() })
      .meta({ description: "What the rules find wrong with it, none when it's valid" }),
  })
  .meta({ description: "A character's sheet", id: "Character" });

/** A character in a page of the user's, as its card shows it. */
export const v1CharacterCard = z
  .strictObject({
    accessRole: z.enum(["owner", "contributor"]).meta({ description: "Whether the user owns it or contributes to it" }),
    description: z.string().nullable(),
    id: v1Id,
    name: z.string(),
    summary: v1CardSummary,
  })
  .meta({ description: "A character, as its card shows it", id: "CharacterCard" });

export const v1CharacterPage = buildPageSchema(v1CharacterCard);

/** How a new character of a ruleset sets its scores of a role: its entities, methods, bounds. */
export const v1Creation = z
  .strictObject({
    entities: z.array(v1Named).meta({ description: "The entities it scores, in the sheet's order" }),
    methods: z
      .array(z.looseObject({ id: z.string(), kind: z.enum(["array", "pointBuy", "roll"]), label: z.string() }))
      .meta({ description: "The ways its scores are made: dice rolled, an array, or points bought" }),
    modifiers: z.record(z.string(), z.number()).meta({ description: "Each score's modifier, by the score" }),
    scores: z.strictObject({ max: z.number(), min: z.number(), start: z.number() }),
  })
  .meta({ description: "How a new character sets its scores of a role", id: "Creation" });

/** An option a new character's creation pick offers, as it's stored, eligible or not. */
export const v1CreationOption = z
  .strictObject({
    description: z.string().nullable(),
    eligible: z.boolean(),
    fields: z.record(z.string(), z.unknown()).meta({ description: "Its fields, by their stored names" }),
    id: v1Id,
    links: z.record(z.string(), z.string()).meta({ description: "The entities it names, by role" }),
    name: z.string(),
    partition: z.string(),
    requirementTree: z.string().optional(),
  })
  .meta({ description: "An option a new character's creation pick offers", id: "CreationOption" });

export const v1CreationOptionPage = buildPageSchema(v1CreationOption);

/** A character imported from another program's file, with what the import says it did. */
export const v1ImportedCharacter = z
  .strictObject({
    character: v1Character,
    report: z
      .strictObject({
        imported: z.array(z.string()),
        issues: z.array(z.string()).meta({ description: "What the save's checks found of the advancements it saved" }),
        program: z.string(),
        unmatched: z.array(z.strictObject({ line: z.number(), reason: z.string(), text: z.string() })),
      })
      .meta({ description: "What the import did: what it imported, and each line it couldn't match" }),
  })
  .meta({ description: "A character imported from another program's file", id: "ImportedCharacter" });

/** An item a character carries. */
export const v1InventoryEntry = z
  .strictObject({
    charges: z
      .strictObject({ remaining: z.number().nullable(), total: z.number().nullable() })
      .nullable()
      .meta({ description: "Its charges, for an item that has them" }),
    groups: z.array(z.number()).meta({
      description: "The groups it's held in, from 0, as its rules place it",
    }),
    id: v1Id,
    item: z
      .strictObject({
        description: z.string().nullable(),
        fields: z.record(z.string(), z.unknown()),
        id: v1Id,
        name: z.string(),
      })
      .meta({ description: "The item, its fields by the names its ruleset declares them" }),
    location: z
      .string()
      .nullable()
      .meta({ description: "Where it's placed, as its rules name the place: none for an item carried" }),
    quantity: z.number(),
    slotLabel: z.string().nullable().meta({ description: "Its place, as its sheet names it" }),
    updatedAt: z.string(),
  })
  .meta({ description: "An item a character carries", id: "InventoryEntry" });

export const v1Inventory = z.array(v1InventoryEntry);

/** A character's links of a role: its picks, those it has anyway, those it may pick. */
export const v1LinkRoom = z
  .strictObject({
    automatic: z.array(v1Named).meta({ description: "Those it has without picking them" }),
    options: z.array(v1Named).meta({ description: "Those it may pick" }),
    picks: z.array(v1Named).meta({ description: "Those it picked" }),
  })
  .meta({ description: "A character's links of a role: its picks, those it has anyway, its options", id: "LinkRoom" });

/** A modifier, a character's own or an entity's: what it changes, how, and by what. */
export const v1Modifier = z
  .strictObject({
    id: v1Id,
    operator: z.string().meta({ description: "`add`, `subtract`, `multiply`, `divide` or `set`" }),
    target: z.string().meta({ description: "The target path it changes, as `…/customization/target` completes it" }),
    targetLabels: z.record(z.string(), z.string()).meta({ description: "Its path's segments, each by its label" }),
    value: z.string(),
    valueLabel: z.string().nullable().meta({ description: "Its value as its target names it, when it names one" }),
    valueType: z.string(),
    updatedAt: z.string().meta({ description: "When it last changed, which an update sends back" }),
  })
  .meta({ description: "A modifier: what it changes, how, and by what", id: "Modifier" });

export const v1Modifiers = z.array(v1Modifier);

/** Why a place can't take one more of a character's items, if it can't. */
export const v1Placement = z
  .strictObject({ warning: z.string().nullable() })
  .meta({ description: "Why a place can't take an item, none when it can", id: "Placement" });

/** A page of a step's options, or of its groups of options. */
export const v1StepOptions = z
  .strictObject({
    grouped: z.boolean().meta({ description: "Whether its items are groups, each a query's `group` opens" }),
    items: z.array(z.union([v1StepOption, v1StepOptionGroup])),
    nextPage: z.number().nullable(),
    page: z.number(),
  })
  .meta({ description: "A page of a step's options, or of its groups of options", id: "StepOptions" });
