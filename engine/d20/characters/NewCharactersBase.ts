import { z } from "zod";

import type { Fields, PartialFieldValues } from "@/engine/core/fields/index.ts";
import {
  type CreationMethod,
  FieldInputs,
  type FieldsPlan,
  type FieldsRequest,
  type FieldWrite,
  type ScoresCreation,
} from "@/engine/core/module/index.ts";
import RulesError from "@/engine/core/RulesError.ts";
import type { RulesetView } from "@/engine/core/view/index.ts";

/** Ruleset-specific score bounds, creation methods, and modifier formula for `NewCharactersBase.describeCreationWith`. */
export interface CreationConfig {
  computeModifier(score: number): number;
  maxScore: number;
  methods: readonly RawCreationMethod[];
  minScore: number;
  orderAbilities<T>(abilities: readonly T[], nameOf: (ability: T) => string): T[];
  startingScore: number;
}

/** What a new character's form reads of a ruleset's view: its abilities, each by its id and name. */
export interface CreationData {
  abilities: readonly ScoresCreation["entities"][number][];
}

/** A creation method as a ruleset's vocabulary writes it (point-buy bounds are derived from its costs). */
export type RawCreationMethod =
  | Exclude<CreationMethod, { kind: "pointBuy" }>
  | Omit<Extract<CreationMethod, { kind: "pointBuy" }>, "max" | "min">;

/** The row's own column a new character's form sends among its fields, by its key: its description, a text or none. */
const OWN_REQUEST = z.object({ description: z.string().nullable().optional() });

/** Shared new-character creation description and field-plan helpers for d20 rulesets. */
export default class NewCharactersBase {
  /** A creation method as a form runs it: a point buy's bounds are the scores its costs price. */
  private static methodOf(method: RawCreationMethod): CreationMethod {
    if (method.kind !== "pointBuy") return method;
    const priced = Object.keys(method.costs).map(Number);
    return { ...method, max: Math.max(...priced), min: Math.min(...priced) };
  }

  /** Builds a ruleset's ability-score creation description from its bounds, methods, and modifier formula. */
  static describeCreationWith(data: CreationData, config: CreationConfig): ScoresCreation {
    const scores = { max: config.maxScore, min: config.minScore, start: config.startingScore };
    const modifiers = Object.fromEntries(
      Array.from({ length: scores.max - scores.min + 1 }, (_, index) => {
        const score = scores.min + index;
        return [score, config.computeModifier(score)];
      }),
    );
    const abilities = data.abilities.map(({ id, name }) => ({ id, name }));
    return {
      entities: config.orderAbilities(abilities, (ability) => ability.name),
      methods: config.methods.map((method) => NewCharactersBase.methodOf(method)),
      modifierLabel: "Mod",
      modifiers,
      scores,
    };
  }

  /** Parses and plans a new character's fields and optional description against the ruleset's character field spec. */
  static planFieldsWith<S extends Fields>(
    view: RulesetView,
    fields: FieldsRequest,
    spec: S,
    parseForm: (view: RulesetView, sent: Record<string, unknown>) => PartialFieldValues<S>,
    writeOf: (parsed: PartialFieldValues<S>) => Record<string, FieldWrite>,
  ): FieldsPlan {
    const { description, ...given } = fields;
    const own = RulesError.parse(OWN_REQUEST, { description }, ["fields"]);
    const parsed = FieldInputs.parseNew(spec, given, (sent) => parseForm(view, sent));
    const written = writeOf(parsed);
    const values = Object.fromEntries(Object.entries(written).filter(([, value]) => value !== null));
    return { fields: values, own: { ...(own.description && { description: own.description }) } };
  }
}
