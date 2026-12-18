# Characters & Campaigns

[← Help home](README.md)

## How does character creation work?

Character creation is one dialog, **Create New Character**, then the level-up wizard for your first level — the same wizard used for every level after.

The dialog has four sections:

1. **Basic Information.** Name, experience points, ruleset, race (a D&D 5th Edition character's species and background), alignment and gender. The ruleset list holds **Core SRD 3.5** and the other published public rulesets, your own and those you contribute to (drafts too), and your campaigns' rulesets. When you own one ruleset to play (a fork of yours), the dialog starts on it. The races are the ruleset's: pick it first. A race that doesn't allow the alignment or gender you picked is greyed out. Picking a race seeds size, base speed, racial modifiers and the languages the character speaks automatically.
2. **Ability Scores.** Pick a **Method** of the ruleset's: Core SRD 3.5's are 4d6 Drop Lowest, 3d6 Straight, Standard Array and Point Buy. **Roll All** rolls the dice methods; each score has its own + and − buttons. What you enter is the *base* score — racial modifiers stack on top.
3. **Physical Details.** Age, height, weight, all optional: they start empty.
4. **Optional Details.** Deity, description, notes, [private notes](#what-is-character-visibility).

Click **Create**: the character's page opens on the [level-up wizard](#what-is-the-level-up-wizard) for level 1. Pick a class, set HP, allocate skill points within the rank cap (D&D 3.5 and Pathfinder), pick feats from the available pools, pick spells if your class has them, review and confirm.

The engine refuses illegal choices at every step: prestige classes you don't qualify for are greyed out and skill ranks above the level-1 cap are blocked (D&D 3.5 and Pathfinder), feats whose prerequisites you don't meet are greyed out, with a tooltip saying what's missing.

A character can't be switched to a different ruleset later — build a new character on the new ruleset.

## Can I import a character from another program?

Yes, from **PCGen**: on your characters list, the **import one from a file** link (beside **Create Character**, and under **Create Your First Character** on an empty list) takes a character file another program saved. Pick the file first: the app reads which program saved it, its version and the rules its character is of (a PCGen file of its 3.5 game mode), then offers the rulesets that import it. A D&D 3.5 ruleset, **Core SRD 3.5** or a fork of it, imports PCGen's 3.5 characters; a character of another game mode (Pathfinder) is refused with why, and a Pathfinder or D&D 5th Edition ruleset imports none yet. Names are matched in the ruleset you pick, so a fork's own classes and items are found.

The character is built as if leveled up one level at a time, so it's checked like one you made yourself. PCGen saves your feats and each skill's ranks without the level you took them at: the import places each feat on the first level that could take it (Weapon Specialization not before Fighter 4) and spreads each skill's ranks over the levels of the class you bought them in. Your ability scores end where PCGen has them, each level taking the increases your ruleset gives it.

The import ends with a report: what it imported, what a level's checks found, and every line of the file it couldn't match, with why. Magic gear the ruleset has no item of (a +3 morningstar) is listed for you to make in your ruleset, then add to the character; class feature choices (a favored enemy), templates and companions aren't imported yet: add them in the app. Your choices of spells and feats come in, picked from your ruleset's own: a sorcerer's or a wizard's known spells go each on the first level whose spell list has room for it at its spell level, as PCGen doesn't save the level you learned it at. The import never makes a spell, a feat or an item in your ruleset: one it hasn't is listed for you to add.

## Which languages can a character speak?

A character speaks the languages its race, its classes, its feats or its items grant it: a dwarf's Common and Dwarven from the start, a druid's Druidic from its first druid level. They show on its sheet and can't be removed. A grant holds while what it asks of the character does, as any modifier: a druid whose alignment is no longer neutral loses Druidic, as he loses his first level's spell slots, and keeps his other druid features. A ruleset grants them with modifiers (`languages.dwarven.known` set to `true`), so a homebrew race or feat can grant any language: see [What are Modifiers?](customization-system.md#what-are-modifiers)

On top of those, the **Languages** field of its sheet adds languages of any kind but a secret one, as many as:

- **Intelligence**: one per point of its Intelligence modifier, its race's adjustment counted but not an item's or a spell's bonus (Intelligence 14: two, but one for a half-orc, whose −2 makes it 12);
- **Speak Language**: one per rank in the skill;
- **Extra Picks**: one more at some prestige class levels (a loremaster's 4th and 8th).

Unlike the SRD, races and classes keep no list of bonus languages to pick from: a dwarf can learn Sylvan as well as Giant. A secret language, Druidic, is never picked: a character speaks it only when something grants it. The field offers only the languages that still fit, and none once every pick is made. Raising Intelligence adds picks, back to the character's first level. Removing a language always saves, even for a character that has more than its room.

The characters list shows each character's ruleset. When your characters are of more than one ruleset, a **Ruleset** filter beside the search shows one ruleset's characters.

**Archive** makes a character read-only and hides it from your lists; **Unarchive** it from its menu: it waits under the Archived filter of your characters. An archived character can also be removed for good with **Delete Permanently**, once it's no longer linked to an active campaign.

## What are Campaigns?

A **campaign** is a shared space tied to one ruleset. Whoever creates it is its first **Game Master**. A Game Master adds players from the campaign's **Players** tab with **Add Player**: an empty slot, or an invite sent to an email address, as a **Player Character** or a **Game Master**. The address field suggests the people you already play or build with: your other campaigns' players and your rulesets' and characters' contributors.

A campaign holds:

- **Players** — its slots: an active player, an unassigned slot, or an invite waiting for an answer (**Invite Pending**, which a Game Master can revoke with **Revoke Invite**). A slot whose player deleted their account stays listed, as **Deleted Account**, and their character in the campaign passes to its longest-seated Game Master, with its notes, portrait and contributors.
- **Characters** — linked by their owner from the campaign's **Characters** tab (**Link Character**), each with its own [visibility setting](#what-is-character-visibility). A character can be in one campaign at a time.
- **Documents** — the Game Masters' folders and documents, in the **Documents** tab, each shown to the players it's [visible to](#what-are-campaign-documents).

A campaign is tied to one ruleset. Every linked character must be built on that exact ruleset, not a fork or parent.

If you have house rules, fork the SRD ruleset and point the campaign at your fork. Players invited to the campaign can build characters on it, even while it's a private Draft: joining the campaign gives them that access.

Roles:

- **Game Master** — every player with that role: adds, invites and removes players, keeps the campaign's documents and chooses who sees each, sees every linked character's full sheet regardless of visibility and can download its PDF, edits the campaign's name and description (**Edit**, in the campaign's **⋮** menu), and archives it. While the campaign isn't archived, a Game Master also edits every linked character as its contributors do (**Edit Character** on its campaign page); its archive, its portrait (a bonded creature's aside, as for contributors), its share link and its contributors stay its owner's, and a character its owner archives is out of their reach. A campaign keeps at least one Game Master: the last one can't be removed, leave or be made a Player Character, so their row offers neither **Edit** nor **Leave**. If the last one deletes their account, the longest-seated player takes over and is told so; with nobody else seated, the campaign is archived.
- **Player Character** — sees other characters according to each character's visibility; edits their own characters; can **Leave** at any time.

Campaigns are a character / ruleset organization layer. They aren't a virtual tabletop — no initiative tracker, dice roller, combat state, maps, or in-app chat.

## What is character visibility?

When you link a character to a campaign, you choose how much other players can see. Change it any time from the Visibility select on its card, in the campaign's Characters tab.

| Visibility | What other players see |
|---|---|
| **Private** | Nothing — the character doesn't appear in their roster. |
| **Partial** | Physical traits only — name, race, age, gender, height and weight. Everything else is hidden: classes and level, alignment, deity, languages, description, notes, stats, feats, spells, equipment. |
| **Public** | The full sheet. |

A Game Master always sees the full sheet of every linked character, including its private notes, and edits it while the campaign isn't archived. Visibility controls player-to-player privacy only.

Each character has two notes fields, under its description:

- **Notes** — seen by anyone who sees the full sheet: the Game Masters, the other players when the character is Public, and anyone with its share link.
- **Private Notes** — seen only by the character's owner, its contributors (invited from the character page's **⋮** menu → **Contributors**), and the Game Masters of its campaign. The owner, its contributors and the Game Masters write them on the character's page. Other players never see them, whatever the visibility, and a share link leaves them out.

Independent of campaign visibility, a character's owner can share it with a public link: **⋮** → **Share**, then **Generate Link**. Anyone with the link sees the full sheet in a browser, without its private notes, and can download its PDF, no account required. **Revoke Link**, in the same dialog, turns it off.

## What are campaign documents?

A campaign's **Documents** tab holds what its Game Masters keep for the campaign, in folders: their maps and prep, and the handouts they give their players. It holds two kinds of things:

- A **document** is a file a Game Master uploads: a picture (PNG, JPEG, WebP or GIF), a PDF, a Word document (.docx) or a text file (.txt or .md), 25 MB at most. **Add → Upload File** picks it, or drop the file on the list; either then asks for its name (the file's, until changed) and who sees it. Opening a document shows a picture or a text file on its page, a PDF opens in its own tab with **Open PDF**, and a Word document downloads with **Download**. **Replace File**, on its row and in its **⋮** menu, swaps its file for another once confirmed: the file it held is deleted, and the document keeps its name and who sees it.
- A **note** is text typed in the app, with no file: **Add → New Note** creates one, and its **⋮** menu edits its text.

**Add → New Folder** adds a folder; folders nest 5 deep at most. Each item changes from its row: **Edit** (its name and who sees it), **Move** (into another folder, or to the top) and **Delete**.

Each folder, document and note has a visibility:

| Visibility | Who sees it |
|---|---|
| **Private** | The Game Masters alone. A new folder, document or note starts Private. |
| **Public** | Every player. |
| **Selected** | The players picked, an unassigned slot among them, for the player who takes it. |

A player sees a folder, a document or a note only when it **and every folder above it** let them: a Private folder hides everything in it, names included. So a Game Master can prepare a reveal: mark the handouts in a Private folder Public, then make the folder Public when the moment comes, and they all appear at once.

A document's file follows its visibility: only those who see the document can open it, and it never has a public link.

Each row tells the Game Masters who sees it (**Seen by every player**, the players' names, or **Seen by no player**), and an edit or a move says at the top of its dialog who it would show the item to or hide it from before it's saved. Opening a folder shows what's in it under its name; the arrow beside the name goes back up.

A player is notified when a folder, a document or a note is shared with them, once for the folder revealed rather than for each document in it, and their tab refreshes on its own. Deleting a folder deletes everything in it. A player removed from the campaign leaves every list they were on.

## What is the Party View?

The campaign's **Characters** tab lists its characters as cards. **Party View**, beside its search (on a phone, under its filter button), opens them over the whole screen, side by side in columns as tall as the screen, in a row that slides: swipe it, scroll it sideways (Shift and the mouse wheel), turn the mouse wheel over it anywhere but a card that scrolls, or use the previous and next arrows at its top. **Load More** waits at the row's end. The **X** at its top right, Escape or the browser's Back closes it. A card that holds more than its column scrolls within it, its name staying at its top, its edge fading while there's more: the mouse wheel over it scrolls it. A Partial character's card is short, so on a screen tall enough the next character's card goes under it, in the rest of the column.

Each card is a character's sheet in brief, what the table needs at a glance first: its combat figures (hit points, initiative, speed, attack bonus, armor class), its ability scores and saving throws, then its identity (alignment, experience points, age…) and its feats, under its race and classes and its description. Click a card to open the full sheet; Back returns to the Party View. It shows each character as its [visibility](#what-is-character-visibility) lets you see it: a Game Master sees every character whole; another player sees a Public character whole, a Partial one's physical traits alone, and no Private one. The page's address keeps it open, so a link to it opens on it.

## What is the Level-Up Wizard?

The **level-up wizard** is the step-by-step dialog that handles every choice for a new level. It runs at level 1 and at every level after. Each step validates against the ruleset.

Your classes show under your character's name, each with its level, then the ruleset: **Fighter 3 · Rogue 1**, as the PDF's first page names them. Click a class to see its levels: its name there opens the class's page in a new tab, and a level's pencil opens it in **Edit Level**. The **+** beside the class's name adds a level of it: it opens the wizard with that class planned for your next level. The character's **⋮** menu has **Add Level**, where a character without a level takes its first, and **Remove Last Level**, which removes your latest level once you confirm. If the character gained or lost a level elsewhere since the page loaded (another tab, a second click), adding or removing one is refused, and the page asks you to refresh, so a level is never added twice or removed by mistake. A shared sheet and a campaign's character page show the classes and their levels, without the class's link, a pencil or **+**. A bonded creature's levels follow its master's: its sheet shows them, without a pencil or **+**.

Steps on Core SRD 3.5:

1. **Class Plan.** Pick the class for this level. Multiclassing is supported. Classes whose prerequisites you don't meet are listed but disabled. A plan stops at character level 20, whatever its classes.
2. **Select HP.** Roll the class's hit die, take the maximum (**Max**), or type the HP gain (the step shows the average); **Roll All** and **Max All** set every level at once. Constitution modifier applies automatically per level.
3. **Ability Increase.** A pick at character levels 4, 8, 12, 16 and 20 (the levels the ruleset's **Settings** give one), which **Next** waits for; at other levels the step says there's none.
4. **Select Skills.** Skill points come from the class formula and the character's Intelligence, its race's adjustment counted but not an item's or a spell's bonus (a half-orc's −2). The **Class** column says which skills are class skills; the rank cap is enforced (level + 3 for class skills, half for cross-class). **Auto** spends the points at random.
5. **Select Feats.** Standard feats at levels 1, 3, 6, 9, 12, 15, 18 in the core rules, or those the ruleset's **Settings** give. Class bonus feats appear at the levels their class grants them. Each slot is tied to its [aptitude pool](rulesets.md#what-are-aptitudes) — only feats tagged for that pool are offered. A Cleric's domains are picked here too, from the Cleric Domain pool. A feat that stacks, such as Toughness, can fill several slots, two at the same level too; one that doesn't is picked once, and isn't offered when you have it already: another of your levels has it, a later one or a planned one too, or your race, an item or another feat gives it, one you pick at this level or a spell you pick included. Picking a feat that gives one you picked already, such as a War Domain Weapon beside its Weapon Focus, drops the given one and frees its slot.
6. **Select Spells.** A Wizard adds spells to the spellbook; a Sorcerer or a Bard picks spells known, pool by pool and spell level by spell level. A Cleric or a Druid knows the whole class list and picks none, the spells another of the character's classes knows included: a Cleric/Wizard's Cleric Spells have the cleric spells of his spellbook too. A class's list knows a spell once: the step leaves out the spells it knows already, at any of your levels, a later one or a planned one too, or that a spell or a feat you pick makes it know, which another class's list can still take (a spell picked that another pick makes known is dropped, its slot freed), and the sheet and the PDF list a spell two classes know under each, at each class's DC. The sheet and the PDF list a cleric's domain slot, one a spell level, under **Domain Spells**, with his domains' spells to fill it, and a specialist wizard's extra slot of her school, one a spell level from the 0th, with her school's spells from her spellbook.
7. **Review Changes.** Final summary of every change. Nothing is saved until you click **Finish All**.

A feat you expected isn't offered — three reasons, in this order:

1. **Prerequisite not met.** Hover the greyed-out feat — the tooltip explains what's missing.
2. **Wrong aptitude.** A General feat won't appear in a Fighter Bonus Feat slot.
3. **Not in your ruleset.** Some feats only exist in extensions like Complete Warrior. Subscribe your fork to the extension.

For mid-campaign characters joining at higher levels, add several levels to the class plan (**Add Level**, or a class's quick-add button): the wizard plans the full path up front and saves it in one go.

The engine validates the *base, permanent character sheet*. Temporary buffs, conditional bonuses (Dodge's `+1`, Mobility's `+4` vs AoO) and activated abilities (Power Attack, Combat Expertise, Smite Evil, Rage) aren't auto-applied. Apply them at the table.

Each weapon on the sheet lists a row per way to attack with it: its own attack, a thrown one for a melee weapon you can throw (a dagger, a spear), and, when a weapon set holds a weapon in each hand, the same with two-weapon fighting's penalties. The Two-Weapon Fighting feats and a light off-hand weapon lessen them, and Improved and Greater Two-Weapon Fighting add off-hand attacks. A ranged or thrown attack gives its **Range**, the farthest it reaches, and its **Increment**, the sheet's and the PDF's alike: "-2 / 110 ft." means its full attack bonus closer than 110 feet, then 2 less for each full 110 feet between you and your target, out to five increments for a thrown weapon (a dagger, a javelin) and ten for a projectile weapon (a bow, a crossbow, a sling). A net reaches only its first increment, 10 feet, so it shows no Increment, and a melee attack shows neither. A weapon thrown that isn't made for throwing (−4, a 10-foot increment) isn't listed: apply it at the table.

The sheet's **Combat** section, and the PDF's, shows your hit points, initiative, speed, base attack bonus and grapple, then each weapon set you switch between: **Set 1** and what its hands hold, its **AC**, **Touch** and **Flat-footed**, then its attacks. A set counts a shield only when it holds one, and what goes with it: a magic shield's bonus, a tower shield's cap on Dexterity, a monk's AC bonus lost only in the sets holding a shield, and the shield's penalties only on that set's attacks. Your skills and your speed have one value each: a shield carried in any set weighs on them. A character holding nothing in a hand has one set, shown without a heading.

A place you wear an item holds as many as it has room for: one at a slot such as the head or the neck, and in each hand of a weapon set; two rings on your fingers; any number of what's worn nowhere in particular (**Other**). So two amulets at the neck, or ten javelins in one hand, are refused when you save: keep one there and the rest carried, in an entry of its own (**Not Equipped**). An entry of two rings takes both fingers. An item saved with more than its place holds before this rule keeps them: you can save it as it is, lower it or carry it, but not add more there or move it to another place.

An item held in a hand can be in several weapon sets: when you add or edit it, pick each set it's in, or a new one, such as the shield you keep while switching from a longsword (Set 1) to a mace (Set 2). Each set it's in must have room for it in that hand, and counts it in its AC and attacks. The inventory, and the PDF's, shows where it's held, **Off Hand (Sets 1, 2)**, and counts it once: its weight, and its penalties to your skills and speed.

The sheet's **Spells** section, and the PDF's, opens on **Spells per Day**: a row per spell list with slots, a column per spell level you have slots at, and your slots per day there, your ability's bonus spells included. A cleric's domain slot and a specialist wizard's school slot count in their class's row as one more, **3+1**, and have no row of their own; the lists under the table still give each spell level's uses.

## Can I export my character?

Yes. Every character can be exported as a printable PDF.

From the character page: **⋮** → **Download PDF**. Generation runs server-side and is queued — usually a few seconds. You'll get a notification when it's ready, with a download link.

The PDF is **edition-aware**: a Core SRD 3.5 character produces a 3.5-flavored sheet — spells organized by level and school, save bonuses split into Fortitude / Reflex / Will, skill columns matching the 3.5 layout. Characters built on a different ruleset produce sheets matching that ruleset's structure.

In a campaign, a Game Master can also download the PDF of any linked character, whatever its visibility: **⋮** → **Download PDF** on the character's campaign page.

The PDF is a snapshot at the moment of export. It doesn't update when you level up — re-export to get the latest.

Separately, a character's owner can share a public link to it from **⋮** → **Share**: it displays the full sheet in a browser, no account required. See [What is character visibility?](#what-is-character-visibility)
