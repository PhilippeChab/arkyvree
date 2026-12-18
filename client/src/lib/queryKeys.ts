import type { InviteKind } from "@/client/src/components/invites/index.ts";

export const QUERY_KEYS = {
  auth: {
    me: ["auth", "me"] as const,
    /**
     * Every sign-in, sign-up, verification, reset and sign-out request: whether one is in flight, whichever page sent
     * it.
     */
    requests: ["auth", "requests"] as const,
    linkedAccounts: ["auth", "linkedAccounts"] as const,
    apiKeys: ["auth", "apiKeys"] as const,
    /** The apps the user connected to the MCP server (Claude, ChatGPT), which Settings lists. */
    connectedApps: ["auth", "connectedApps"] as const,
    /** An app's sign-in the consent page answers. */
    oauthAuthorization: (id: string) => ["auth", "oauthAuthorization", id] as const,
    /** Who may make an account on the instance, which the sign-up and sign-in pages read. */
    signUpPolicy: ["auth", "signUpPolicy"] as const,
    /** What an invite link's token reads as, which the sign-up page opened with it reads. */
    inviteLink: (token: string) => ["auth", "inviteLink", token] as const,
  },
  /** What the instance's admins run: its sign-up setting, its invite links and its accounts. */
  admin: {
    settings: ["admin", "settings"] as const,
    inviteLinks: ["admin", "inviteLinks"] as const,
    accountLists: ["admin", "accounts"] as const,
    accounts: (search: string) => ["admin", "accounts", search] as const,
  },
  rulesets: {
    lists: ["rulesets", "list"] as const,
    list: (filters?: Record<string, unknown>) => ["rulesets", "list", filters] as const,
    detail: (id: string) => ["rulesets", "detail", id] as const,
    section: (id: string, section: string) => ["rulesets", "detail", id, section] as const,
    /** A picker's search in a section; nested under the section so it refreshes with it. */
    sectionSearch: (id: string, section: string, search: string, scope?: string) =>
      ["rulesets", "detail", id, section, "autocomplete", search, scope] as const,
    /** The extensions a ruleset subscribes to. */
    extensions: (id: string) => ["rulesets", "detail", id, "extensions"] as const,
    /**
     * How a new character of the ruleset sets its scores of a scored link's role (`role`), and the entities it scores
     * in its sheets' order. Nested under `creations`, which a write to the ruleset's content refreshes.
     */
    characterCreation: (id: string, role: string) => ["rulesets", "detail", id, "creation", role] as const,
    /** Every scored link's creation of the ruleset (`characterCreation`'s). */
    creations: (id: string) => ["rulesets", "detail", id, "creation"] as const,
    /**
     * The templates of a kind (`kind`) of a type (`type`: the weapons, armors or shields an item can be based on).
     * Nested under the kind's section key so a write of one of its entities refreshes them too.
     */
    templates: (id: string, kind: string, type: string) => ["rulesets", "detail", id, kind, "templates", type] as const,
    /** One item's details, as a character's add dialog reads them; nested like `templates`. */
    item: (id: string, kind: string, itemId: string) => ["rulesets", "detail", id, kind, "item", itemId] as const,
    ownerDetail: (id: string, ownerId: string) => ["rulesets", "detail", id, "owner", ownerId] as const,
    ownerLinks: (id: string, ownerId: string, segment: string) =>
      ["rulesets", "detail", id, "owner", ownerId, segment] as const,
    ownerTable: (id: string, ownerId: string, table: string) =>
      ["rulesets", "detail", id, "owner", ownerId, "table", table] as const,
    /** A progression owner's owned entities, nested in the owner its saves refresh. */
    owned: (id: string, ownerId: string) => ["rulesets", "detail", id, "owner", ownerId, "owned"] as const,
    ownerProgression: (id: string, ownerId: string) =>
      ["rulesets", "detail", id, "owner", ownerId, "progression"] as const,
    /** The feature a typed name creates on a progression owner, nested in its progression, which a create refreshes. */
    ownerNewFeature: (id: string, ownerId: string, name: string) =>
      ["rulesets", "detail", id, "owner", ownerId, "progression", "newFeature", name] as const,
    /** What a save of a progression owner's tables (`body`) would leave them at, nested in its progression. */
    ownerProgressionPlan: (id: string, ownerId: string, body: object) =>
      ["rulesets", "detail", id, "owner", ownerId, "progression", "plan", body] as const,
    /** What a save of a progression owner's draft (`body`) would give its grants, nested in its plans. */
    ownerProgressionNotes: (id: string, ownerId: string, body: object) =>
      ["rulesets", "detail", id, "owner", ownerId, "progression", "plan", "notes", body] as const,
    /** Every answer a progression owner's tables' drafts got, which its save drops. */
    ownerProgressionPlans: (id: string, ownerId: string) =>
      ["rulesets", "detail", id, "owner", ownerId, "progression", "plan"] as const,
    sectionGrouped: (id: string, section: string) => ["rulesets", "detail", id, section, "grouped"] as const,
    familyVariants: (id: string, section: string, family: string) =>
      ["rulesets", "detail", id, section, "family", family] as const,
    entity: (id: string, entityType: string, entityId: string) =>
      [...QUERY_KEYS.rulesets.entityPages(id, entityType), entityId] as const,
    /** Every entity page of a kind (`entityType`): a class's levels' pages, which a create or a delete of one changes. */
    entityPages: (id: string, entityType: string) => ["rulesets", "detail", id, "entity", entityType] as const,
    /**
     * An entity's customization tab's rows (its modifiers, its requirements), nested in the ruleset its saves refresh.
     */
    customization: (id: string, entityType: string, entityId: string, tab: "modifiers" | "requirements") =>
      ["rulesets", "detail", id, "customization", entityType, entityId, tab] as const,
    targetCompletions: (id: string, prefix: string, kind: string, search: string, entityType?: string) =>
      ["rulesets", "detail", id, "targetCompletions", prefix, kind, search, entityType] as const,
    /** What a target path takes, once it's complete and its entity type takes it. */
    targetPath: (id: string, kind: string, path: string, entityType?: string) =>
      ["rulesets", "detail", id, "targetPath", kind, path, entityType] as const,
    changes: (id: string) => ["rulesets", "detail", id, "changes"] as const,
    /**
     * Every entity of a kind of the ruleset (its abilities, its saves), for pickers and columns: nested under its
     * kind's section key, so invalidating the section refreshes the pickers too.
     */
    options: (id: string, type: string) => ["rulesets", "detail", id, type, "options"] as const,
    /** The ruleset's Settings: its own fields' values. */
    settings: (id: string) => ["rulesets", "detail", id, "settings"] as const,
  },
  campaigns: {
    lists: ["campaigns", "list"] as const,
    list: (filters?: Record<string, unknown>) => ["campaigns", "list", filters] as const,
    /** Every campaign's own data and tabs: what a character's change can show in, whichever campaigns list it. */
    details: ["campaigns", "detail"] as const,
    detail: (id: string) => ["campaigns", "detail", id] as const,
    section: (id: string, section: string) => ["campaigns", "detail", id, section] as const,
    characterDetail: (campaignId: string, characterId: string) =>
      ["campaigns", "detail", campaignId, "character", characterId] as const,
    /** A folder or a document: nested in the Documents tab, which a save refreshes. */
    documentDetail: (campaignId: string, documentId: string) =>
      ["campaigns", "detail", campaignId, "documents", documentId] as const,
    /** Every seat, which a Selected item's players are picked from: beside the Players tab's searches, never one of them. */
    seats: (campaignId: string) => ["campaigns", "detail", campaignId, "seats"] as const,
  },
  characters: {
    lists: ["characters", "list"] as const,
    list: (filters?: Record<string, unknown>) => ["characters", "list", filters] as const,
    /** The rulesets a list's view holds characters of: nested in the lists, which a character's change refreshes. */
    rulesets: (view: string) => ["characters", "list", "rulesets", view] as const,
    detail: (id: string) => ["characters", "detail", id] as const,
    contributors: (id: string) => ["characters", "detail", id, "contributors"] as const,
    inventory: (id: string) => ["characters", "detail", id, "inventory"] as const,
    /**
     * What a character has of a picked link's role (`role`) and may pick, for its form's picks: nested in the
     * character, which a save refreshes.
     */
    links: (id: string, role: string, query: Record<string, unknown>) =>
      ["characters", "detail", id, "links", role, query] as const,
    /**
     * What keeps a slot from taking an item, as an inventory dialog asks it: nested in the inventory, which a save
     * refreshes.
     */
    inventoryPlacement: (id: string, query: Record<string, unknown>) =>
      ["characters", "detail", id, "inventory", "placement", query] as const,
    modifiers: (id: string) => ["characters", "detail", id, "modifiers"] as const,
    unlinked: (campaignId: string, filters?: Record<string, unknown>) =>
      filters
        ? (["characters", "unlinked", campaignId, filters] as const)
        : (["characters", "unlinked", campaignId] as const),
    /** A new character's creation pick's options (`role`'s), as the fields that narrow them hold (`filters`). */
    creationOptions: (rulesetId: string, role: string, filters?: Record<string, unknown>) =>
      ["characters", "creationOptions", rulesetId, role, filters] as const,
    /**
     * An advancement read's cache: its key holds the query (or the body) it sends, so no parameter is left out of it.
     */
    advancement: {
      all: (characterId: string) => ["characters", "advancement", characterId] as const,
      plan: (characterId: string, body: Record<string, unknown>) =>
        ["characters", "advancement", characterId, "plan", body] as const,
      savedPlan: (characterId: string, advancementId: string) =>
        ["characters", "advancement", characterId, "savedPlan", advancementId] as const,
      stepOptions: (characterId: string, step: string, query: Record<string, unknown>) =>
        ["characters", "advancement", characterId, "stepOptions", step, query] as const,
      steps: (characterId: string, query?: Record<string, unknown>) =>
        ["characters", "advancement", characterId, "steps", query] as const,
    },
  },
  legal: {
    ogl: ["legal", "oglLicense"] as const,
  },
  /** What every base rules' rulesets share: their words, kinds and license, the same for anyone. */
  rules: ["rules"] as const,
  shared: {
    character: (shareToken: string) => ["shared", "character", shareToken] as const,
  },
  invites: {
    all: ["invites"] as const,
    /**
     * An answer's mutation, accept or reject: shared, so every surface can tell which invites are being answered,
     * whichever surface the click came from.
     */
    answer: ["invites", "answer"] as const,
    detail: (kind: InviteKind, id: string) => ["invites", kind, id] as const,
    /** The people an invite to a record suggests, by what its address holds: those the user shares something with. */
    invitees: (record: Record<string, string>, search: string) => ["invites", "invitees", record, search] as const,
  },
  dashboard: {
    stats: ["dashboard", "stats"] as const,
  },
  activities: {
    all: ["activities"] as const,
    list: (filters?: Record<string, unknown>) => ["activities", "list", filters] as const,
    /** Where an activity's or a notification's target is now, resolved as it's opened. */
    target: (targetType: string, targetId: string, rulesetId: string | undefined) =>
      ["activities", "target", targetType, targetId, rulesetId] as const,
  },
  notifications: {
    all: ["notifications"] as const,
    /** The unread notifications, which the bell counts and lists. */
    unread: ["notifications", "unread"] as const,
    list: (filters?: Record<string, unknown>) => ["notifications", "list", filters] as const,
  },
  attachments: {
    slot: (recordType: string, recordId: string, name: string) => ["attachments", recordType, recordId, name] as const,
  },
};
