import { Text, View } from "@react-pdf/renderer";

import type { ScoresBlock } from "@/engine/core/module/index.ts";
import { FONT_SIZE } from "@/engine/d20/sheet/index.ts";
import type CharacterResponse from "@/engine/rulesets/dnd5/characters/description/CharacterResponse.ts";
import AbilityRules from "@/engine/rulesets/dnd5/rules/AbilityRules.ts";

import { ABILITIES_PER_ROW } from "./AbilityScores.tsx";
import SheetFormat from "./SheetFormat.ts";
import { styles } from "./styles.ts";

type Sheet = ReturnType<typeof CharacterResponse.buildSheet>;

/**
 * A character's saving throws (`block`, its sheet's), a box each, as narrow as an ability score's and as many a row.
 * Each box is labeled by the abbreviation of the ability its rules link it to (`saves`' link, among `abilities`:
 * Constitution's CON), a proficient one marked (CON *), one named otherwise than its ability ("Fortitude") with its
 * name under it, and gives its total and its ability / proficiency / misc. `fill`: its boxes stretched to the row's
 * height, their content centered, its lines sharing it.
 */
function SavingThrows({
  abilities,
  block,
  fill,
  saves,
}: {
  abilities: Sheet["abilities"];
  block: ScoresBlock;
  fill: boolean;
  saves: Sheet["saves"];
}) {
  const { scores } = block;
  // The last row's empty boxes, which keep its boxes under the first row's
  const fillers = (ABILITIES_PER_ROW - (scores.length % ABILITIES_PER_ROW)) % ABILITIES_PER_ROW;
  return (
    <View
      style={[styles.row, { justifyContent: "space-between" }, fill ? { flexGrow: 1, alignContent: "stretch" } : {}]}
    >
      {scores.map((score) => {
        const save = saves[score.key];
        const ability = abilities.find(({ key }) => key === save?.abilityKey);
        const short = ability?.abbreviation ?? AbilityRules.abbreviate(score.key);
        return (
          <View key={score.key} style={[styles.saveBox, { width: "16%", justifyContent: "center", marginBottom: 6 }]}>
            <Text style={styles.abilityName}>{save?.proficient ? `${short} *` : short}</Text>
            {ability?.key !== score.key && (
              <Text style={{ fontSize: FONT_SIZE.xs, color: "#666", textAlign: "center" }}>{save?.name}</Text>
            )}
            <Text style={styles.abilityScore}>{SheetFormat.valueOf(score)}</Text>
            <Text style={{ fontSize: FONT_SIZE.xs, color: "#666", marginTop: 2, textAlign: "center" }}>
              {score.parts.map(({ value }) => value).join(" / ")}
            </Text>
          </View>
        );
      })}
      {Array.from({ length: fillers }, (_, i) => (
        <View key={`filler-${i}`} style={{ width: "16%" }} />
      ))}
    </View>
  );
}

export default SavingThrows;
