import type { FieldsPlan, FieldsRequest, ScoresCreation } from "@/engine/core/module/index.ts";
import type { RulesetView } from "@/engine/core/view/index.ts";
import { type CreationData, NewCharactersBase } from "@/engine/d20/characters/index.ts";
import { RULESET_LIMITS } from "@/engine/rulesets/dnd3.5/limits.ts";
import AbilityRules from "@/engine/rulesets/dnd3.5/rules/AbilityRules.ts";
import { MIN_ABILITY_SCORE, STARTING_ABILITY_SCORE } from "@/vocabulary/dnd3.5/abilities.ts";
import { CREATION_METHODS } from "@/vocabulary/dnd3.5/creation.ts";
import { CHARACTER_FIELDS } from "@/vocabulary/dnd3.5/fields/index.ts";

import CharacterValues from "./CharacterValues.ts";

/** New character creation description and field-plan helpers bound to this ruleset's abilities and fields. */
export default class NewCharacters {
  static describeCreation(data: CreationData): ScoresCreation {
    return NewCharactersBase.describeCreationWith(data, {
      computeModifier: (score) => AbilityRules.computeModifier(score),
      maxScore: RULESET_LIMITS.abilityScore,
      methods: CREATION_METHODS,
      minScore: MIN_ABILITY_SCORE,
      orderAbilities: (abilities, nameOf) => AbilityRules.orderAbilities(abilities, nameOf),
      startingScore: STARTING_ABILITY_SCORE,
    });
  }

  static planFields(view: RulesetView, fields: FieldsRequest): FieldsPlan {
    return NewCharactersBase.planFieldsWith(
      view,
      fields,
      CHARACTER_FIELDS,
      (v, sent) => CharacterValues.parseForm(v, sent),
      (parsed) => CharacterValues.writeOf(parsed),
    );
  }
}
