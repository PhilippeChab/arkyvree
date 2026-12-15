# Rulesets

[← Help home](README.md)

## What is a Ruleset?

A **ruleset** is the complete set of rules for a game system. Every character belongs to exactly one ruleset and is bound by its rules.

A ruleset holds what its game system has. A D&D 3.5 one holds:

- **Abilities** — Strength, Dexterity, etc.
- **Races** — size, speed, racial modifiers.
- **Classes** with their level-by-level progression — BAB, saves, skill points, granted features.
- **Skills**, including subtypes like Knowledge subcategories.
- **Feats** with their prerequisites and effects.
- **Spells**, organized into spellcasting pools.
- **Items** — weapons, armor, shields, gear, magic items.
- **Aptitudes** — pools of choosable options at certain class levels (Fighter Bonus Feats, Cleric Domains).
- **Mechanics** — free-form rules the system doesn't model on the sheet (trip, grapple, bull rush).
- **Settings** — the ruleset's own rules, such as the ability a character's skill points come from, and the levels that give every character a feat or an ability score increase.
- **Customization** — the layer that wires it all together (an entity's fields, the rules data of its own form; requirements; modifiers).

The base rulesets, **Core SRD 3.5** with its sourcebook extensions, **Core PSD 1** and **Core SRD 5**, are read-only — they're maintained by us. To change anything in them, make your own copy. See [What is forking?](forking-and-syncing.md#what-is-forking)

## What is the Ruleset lifecycle?

A user-owned ruleset has three states: **Draft**, **Published**, **Archived**. The base rulesets and their sourcebook extensions stay Published — they're maintained by us and have no lifecycle.

**Campaign access is independent of lifecycle state.** If you invite players into a campaign linked to one of your rulesets, those players get character-creation access to the ruleset — even if it's a private Draft. The campaign membership is the access grant.

### Draft

The starting state of a fork. Your rulesets all start as a fork of a base ruleset.

- Add, edit, and delete any entity. An entity that's already been picked by a character on this ruleset, or on a fork that subscribes to it as an extension, can't be deleted — the platform blocks it.
- Within a kind, a name belongs to one entity: a new feat, spell, list, item… or one you rename can't take a name the ruleset already shows, whether its own or one from its base ruleset or extensions. A name you renamed an entity away from, or one you deleted from your fork, is free again. If an extension's author later gives one of theirs a name of yours, your ruleset shows yours alone.
- Subscribe to and unsubscribe from extensions. The same in-use rule applies: you can't unsubscribe from an extension while a character on the ruleset has picked content only it has. A core feat or spell it changes doesn't count: the character keeps the core version (or your edit of it, which stays), unless your ruleset has given another entry that version's name since, which blocks unsubscribing until you rename it.
- Not visible in public listings. Only you, invited contributors and the players of a campaign on it find it.
- You can build characters on it while iterating.

### Published

When it's ready to share, choose **Publish** in the ruleset's **⋮** menu and confirm with **Publish Ruleset**. Owner only.

- Other users can find it and build characters on it (subject to its public/private setting). Published as an extension, it can be subscribed to from their own forks. Only base rulesets can be forked, so nobody can fork it.
- Editing rules don't change. You can still add, edit, and delete entities, and subscribe to or unsubscribe from extensions — gated by the same in-use check as Draft.
- The new responsibility is social: deletions now affect other people's characters, and the forks that subscribe to it as an extension. The in-use check counts their characters too, so you can't silently break them.
- Publishing is one-way. There's no Published → Draft transition; archive then unarchive if you need to.

### Archived

Choose **Archive** in the ruleset's **⋮** menu to retire it. Allowed any time, from Draft or Published, to its owner and its Admin contributors.

- Fully read-only. No edits, subscriptions, or entity changes.
- Its **Contributors** stay listed: the owner or an Admin can still remove one, and a contributor can still leave. Invites and role changes wait until it's unarchived.
- Existing characters and campaigns linked to it keep working — the entity data stays live, so they keep resolving and can still be played and leveled up.
- Choose **Unarchive** in its **⋮** menu to return it to Draft: it waits under the Archived filter of your rulesets. Owner only.

### Transitions

- Fork → **Draft**.
- **Draft → Published** (Publish, owner only).
- **Draft → Archived** or **Published → Archived** (Archive).
- **Archived → Draft** (Unarchive, owner only).

There's no direct Published → Draft path. To take a published ruleset back to Draft, archive it then unarchive.

A ruleset can't be deleted: Archive it when you want to step away from it without losing it. Deleting an entity you added is permanent; deleting one your fork inherits can be undone from **Local Changes** (see [What is forking?](forking-and-syncing.md#what-is-forking)).

## How do I edit a class's progression?

A class's **Progression** tab shows its table, level by level, and edits it all at once. Nothing is written until **Save Progression**, which lists every change first.

**Add Level** adds the class's next levels, as many as you pick under **Levels to Create**: 1, 5, 10 or 20 (cut short at the last level a class can have: 20, or 40 in D&D 3.5 and Pathfinder, whose levels go past 20th). The dialog says which ("Adds levels 1 to 10 to Fighter."). You pick the base attack bonus, each save and the skill points once, starting from what the class's levels already follow, and every new level carries on from the one before it, adding what its progression adds there: Poor base attack after a +15 level 15 gives +16 at level 16 and +18 at level 20. Under each choice, the dialog shows what the first and last new levels get. While the progression below the table has changes you haven't saved, **Add Level** waits: save or discard them first. "Levels 1 to 10, base attack Medium, Fortitude Good, Reflex Poor, Will Good, 4 skill points" makes ten levels, which the table shows straight away. They're all made or none is. A level's feats, and a value that follows no preset, are set afterwards, below the table or on the level's page. Only a class's last level can be deleted, from its page, so a class never has a gap that would stop its characters at it.

In D&D 3.5, a class's levels past 20th add nothing to the base attack bonus or saves: its table shows there what a character of that level has, its 20th's and the epic bonus (a Barbarian 21: +21/+16/+11/+6, Fortitude +13 at 22nd). Neither the progression nor **Add Level** sets them.

- **Base attack bonus and saves** follow a preset: Good, Medium or Poor for the base attack bonus, Good or Poor for a save. Clicking one sets every level. **Custom** (or **Edit Levels**, for a class that follows no preset) shows each level's value, greyed where it follows the preset, so you only type the levels that differ; **Set Levels** sets, raises or lowers a range of levels at once.
- **Skill points** are one number a level, or set level by level (**Vary by Level**) for a class whose levels differ.
- **Familiar, Animal Companion and Special Mount** have no base attack bonus, saves or skill points columns: a familiar takes its master's base attack bonus, saves and skill ranks, and an animal companion and a special mount work theirs out from their Hit Dice (a mount takes its master's saves where they're better). Their levels follow their master's, so they spend no skill points.
- **Class features and feat pools**: each feature or pool has a row with a button per level. **Add Class Feature** and **Add Feat Pool** add a row, and a row's bin removes it (its levels clear, and **Save Progression** takes it off the class).
  - **Add Class Feature** offers the class's own features first (a Cleric's are in "Cleric Class Feature"), then those of a pool its levels already grant features through, and General feats. Type a name it doesn't have and pick **Create**: "Hex" on a Witch makes "Hex (Witch)" in "Witch Class Feature", creating that pool with the class's first feature. A created feature isn't picked at level up, and isn't Stackable until you turn that on on its page; describe it there too.
  - **Add Feat Pool** offers every feat pool, the class's own first (those named after it, such as Cleric Domain), then the others by name (Fighter Bonus Feat, General, Wizard Bonus Feat…). A class's feature pool, such as "Fighter Class Feature" or the class's own, isn't offered: it holds the features a class's levels grant outright, which a pick can't choose.
  - Clicking a level fills it, granting the feature there, and clicking a filled level empties it. A character takes a feat that isn't **Stackable** once, so such a feature is granted at one level: clicking another of its levels moves it there, as its tooltip says. To grant a feature at several levels, as Sneak Attack is, turn on **Stackable** on the feat's page. While a class grants a feature at several levels, it stays Stackable: turning it off is refused, since those levels would give nothing. A class saved before this rule may grant one at a second level, such as a copy of the Monk with Flurry of Blows at 1 and 11: that level is struck through, its tooltip saying it gives nothing, and clicking it clears it.
  - A pool's empty level gives a pick in it. Clicking a filled level opens a box that sets how many picks it gives (a Cleric's two domains at level 1), or removes them.

Its **Spells** tab holds the class's spells per day and spells known (how many spells it picks at each spell level) as the book prints them: type a total in a cell (Enter moves down), paste a table from a book, a PDF or a spreadsheet (**Paste a Table**, then **Fill Grid**, or straight into a cell), or start from another class's table (**Start From a Class**). Once a level knows **All** of a spell level's spells, every level after it does too. Each time you leave a cell or fill the grid (a paste, **Start From a Class**, **Empty**), the tables show what saving them gives: a spell level the class knows spells of reads 0 a day until you give it slots. **Save Spells** writes both tables. A class with no spell list yet, such as a Barbarian, shows no tables: **Create Barbarian Spells** makes its list, and its tables then show, ready to fill. Its first **Add Spells** on the Spell List tab makes the same list.

Its **Spell List** tab lists the spells on the class's list, one spell level at a time. **Add Spells** adds several at once: search and pick them (a spell already on the list is greyed), choose their spell level, and they all join the list in one save, each keeping the other lists it's on. A spell's **Remove** takes it off this list alone. Adding or removing a spell your fork inherits copies the spell into your ruleset first, as editing it on its own page does, so **Local Changes** can undo it. A class with no spell list yet, such as a new Witch, still offers **Add Spells**: its first add makes the class's list, named after it ("Witch Spells"), with the spells you picked, and the class's **Spells** tab then sets that list's spells per day. A class's spell list goes by its name, so rename a new class before its first **Add Spells**, or once its **Spells** tab gives the list spells per day. Removing a list's last spell keeps the list.

Unsaved changes stay while you switch between the class's tabs. Leaving the class, or reloading the page, asks first.

Editing an inherited class copies it into your ruleset first, as any edit does.

## What are Aptitudes?

An **aptitude** is a pool of choices that opens at certain class levels. The level-up wizard reaches into the right pool whenever it asks you to pick something.

Examples on the SRD ruleset:

- **Fighter Bonus Feat** — picks at Fighter levels 1, 2, 4, 6, 8, 10, …
- **Cleric Domain** — two picks at Cleric level 1, from the Player's Handbook's 22 domains and those of the extensions the ruleset subscribes to (Complete Divine's 20, Complete Warrior's 5).
- **Divine Crusader Domain** — one pick at Divine Crusader level 1 (Complete Divine): her spell list is that domain's spells.
- **Wizard Spells** — spells added to the spellbook at every level.
- **Sorcerer Spells** — the spontaneous spell list, picked as spells known.
- **General** — the standard "any feat" pool, available at character levels 1, 3, 6, 9, … (the ruleset's **Settings** say which) Every character's general feats count toward the aptitude named General, so it keeps that name and can't be deleted.

An aptitude defines:

- **Which entities show up** at a given pick — only entities tagged for that aptitude.
- **How many picks are granted** at each class level.
- For spell pools, **which spell levels** are available at each character level.

Aptitudes are for choices the player actively makes. Automatic class features like Barbarian Rage or Trapfinding aren't aptitudes — they're class-granted feats applied without a pick.

## What are Mechanics?

**Mechanics** are free-form rule entries for things the system doesn't put on the character sheet — the procedural rules that come up during play but don't reduce to a flat number.

In Core SRD 3.5 the typical entries are: trip, disarm, grapple, bull rush, overrun, sunder, aid another, flanking — anything in the combat chapter that's a procedure rather than a stat.

Each entry stores a description. The Mechanics tab on a ruleset surfaces them so anyone playing on that ruleset can read them.

Use them to:

- Document how a rule works at your table.
- Override the default ruling when your group plays it differently.
- Note errata or clarifications.

Mechanics are documentation. They don't gate or modify anything; the system doesn't read them. For rules with effects on the sheet, use [modifiers](customization-system.md#what-are-modifiers) and [requirements](customization-system.md#what-are-requirements).

## How do I export or import a ruleset pack?

A **ruleset pack** (`.arkyvree.json`) is a portable, UUID-free JSON file holding a user-created ruleset's own changes relative to its base rules: added and modified entities, class levels, name-resolved links, modifiers, requirements, deletions, subscribed extensions, and ruleset settings.

- **Export:** open any user-created ruleset (fork or extension) you can export, open its **⋮** menu, and choose **Export Pack** to download `<ruleset>.arkyvree.json`. System rulesets are already built into every instance and aren't packable. Packs are deterministically sorted so they diff cleanly in Git and can be shared with other tables or self-hosted instances.
- **Import:** open **Rulesets**, choose **Import Pack**, and pick a `.arkyvree.json` file. Arkyvree validates the pack against the matching base ruleset, resolves any subscribed extensions, previews what it will write, and imports it into a new **Draft** ruleset you own. If the pack matches a ruleset you can already edit (by its stable Pack ID), Arkyvree offers to **Update Existing** in place or **Import as New**.
- **Update in place:** open an editable ruleset's **⋮** menu and choose **Update Pack** (or upload a newer version via **Import Pack**). Arkyvree matches existing entities by their stable pack key and name so edits and renames keep their existing entity IDs, reverts dropped overrides back to base, and keeps any entity currently in use by characters instead of deleting it.
