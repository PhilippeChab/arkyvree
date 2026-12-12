import { CharacterComponent } from "@/engine/core/character/index.ts";
import type { RulesetData, RulesetView } from "@/engine/core/view/index.ts";
import { stripSeparators } from "@/shared/text.ts";

/** A language as the character's target paths read it: whether the character speaks it, picked or granted. */
interface LanguageEntry {
  known: boolean;
}

/** What the languages' target paths read: each language by slug (`known`) and `extrapicks`. */
interface LanguagesData {
  [slug: string]: LanguageEntry | number;
  extrapicks: number;
}

/** Two languages by their names, A to Z. */
function byName(a: { name: string }, b: { name: string }) {
  return a.name.localeCompare(b.name);
}

/** Shared languages component base for d20 rulesets: tracks picked, modifier-granted, and extra-pick languages. */
export default abstract class LanguagesComponentBase<
  D extends { languages: readonly L[] },
  L extends { id: string; name: string },
> extends CharacterComponent<D> {
  private readonly data: LanguagesData = { extrapicks: 0 };

  /** The ids of the languages a modifier grants the character (`grant`). */
  private readonly grantedIds = new Set<string>();

  /** Each of the ruleset's languages the paths reach, by its slug. */
  private readonly languages = new Map<string, L>();

  /** All languages visible in the ruleset view. */
  protected abstract allLanguages(rulesetData: RulesetData): readonly L[];

  /** Initializes an entry for each of the ruleset's languages, marking picked ones as known. */
  override initialize({ languages }: Pick<D, "languages">, { rulesetData }: RulesetView) {
    const pickedIds = new Set(languages.map(({ id }) => id));
    for (const language of this.allLanguages(rulesetData)) {
      const slug = stripSeparators(language.name);
      if (slug in this.data) continue;
      this.languages.set(slug, language);
      this.data[slug] = { known: pickedIds.has(language.id) };
    }
  }

  /** Extra language picks granted by modifiers. */
  getExtraPicks(): number {
    return this.data.extrapicks;
  }

  /** Languages granted by modifiers (spoken without a pick), sorted by name. */
  getGranted(): L[] {
    return this.getSpoken().filter(({ id }) => this.grantedIds.has(id));
  }

  getLanguages(): LanguagesData {
    return this.data;
  }

  /** Every language the character speaks once modifiers apply: granted first, then picked, each sorted by name. */
  getSpoken(): L[] {
    const spoken = [...this.languages]
      .filter(([slug]) => {
        const entry = this.data[slug];
        return typeof entry === "object" && entry.known;
      })
      .map(([, language]) => language);
    return [
      ...spoken.filter(({ id }) => this.grantedIds.has(id)).toSorted(byName),
      ...spoken.filter(({ id }) => !this.grantedIds.has(id)).toSorted(byName),
    ];
  }

  /** Records a language (`languageId`) granted by a modifier. */
  grant(languageId: string): void {
    this.grantedIds.add(languageId);
  }
}
