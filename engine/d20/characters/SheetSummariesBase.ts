import type { RulesetSummary } from "@/engine/core/module/index.ts";

/** Ruleset-specific class-level wording and formatting for `SheetSummariesBase`. */
export interface SheetSummaryFormat {
  formatClassLevel(name: string, level: number): string;
  levelWord: { many: string; one: string };
  separator: string;
}

/**
 * A d20 character's classes, as its sheet reads them: each its class, the character's level in it, and its levels in
 * it, in the order it took them.
 */
export type SheetClasses = Record<
  string,
  {
    klass: { id: string; name: string };
    level: number;
    levels: { advancement: { id: string }; classLevel: { position: number } }[];
  }
>;

/** Shared sheet header summary builder for d20 rulesets. */
export default class SheetSummariesBase {
  /** Builds the header tracks and level-action labels for a character's class levels. */
  static describeWith(classes: SheetClasses, format: SheetSummaryFormat): RulesetSummary {
    const { many, one } = format.levelWord;
    const oneLower = one.toLowerCase();
    return {
      separator: format.separator,
      words: {
        add: `Add ${one}`,
        edit: `Edit ${one}`,
        removeLast: `Remove Last ${one}`,
        removeLastMessage: `Are you sure you want to remove the last ${oneLower}? This action cannot be undone.`,
        deleteMessage:
          "Are you sure you want to permanently delete this character? Its levels, abilities, inventory, attachments " +
          "and customizations go with it. This action cannot be undone.",
        removed: `${one} removed`,
        removeFailed: `Failed to remove ${oneLower}`,
        saveFailed: `Failed to finalize ${oneLower} up`,
        updated: `${one} updated`,
      },
      tracks: Object.values(classes).map(({ klass, level, levels }) => {
        const label = format.formatClassLevel(klass.name, level);
        return {
          id: klass.id,
          entityType: "classes",
          name: klass.name,
          label,
          words: { open: `${label} ${many}`, popoverLabel: `${klass.name} ${many}`, add: `Add ${klass.name} ${one}` },
          advancements: levels.map(({ advancement, classLevel }) => ({
            id: advancement.id,
            label: `${one} ${classLevel.position}`,
            edit: `Edit ${klass.name} ${one} ${classLevel.position}`,
          })),
        };
      }),
    };
  }
}
