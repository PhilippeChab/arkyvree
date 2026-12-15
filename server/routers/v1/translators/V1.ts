import { toV1Activity } from "./activities.ts";
import {
  toV1AdvancementPlan,
  toV1AdvancementPlanAnswer,
  toV1AdvancementSteps,
  toV1StepOptions,
} from "./advancements.ts";
import { toV1Attachment } from "./attachments.ts";
import {
  toV1Campaign,
  toV1CampaignCharacter,
  toV1CampaignCharacterLink,
  toV1CampaignCharacterSummary,
  toV1CampaignInvite,
  toV1CampaignPlayer,
  toV1CampaignSummary,
  toV1LinkableCharacter,
  toV1PlayerSlot,
} from "./campaigns.ts";
import {
  toV1Character,
  toV1Characters,
  toV1Creation,
  toV1CreationOption,
  toV1ImportedCharacter,
  toV1Inventory,
  toV1InventoryEntry,
  toV1LinkRoom,
  toV1Modifier,
  toV1Modifiers,
  toV1Placement,
} from "./characters.ts";
import { toV1Contributor, toV1Contributors } from "./contributors.ts";
import {
  toV1Entity,
  toV1EntityGroup,
  toV1EntityLinks,
  toV1EntitySummary,
  toV1EntityTable,
  toV1LabeledModifiers,
  toV1LabeledRequirements,
  toV1OwnedEntity,
  toV1PathCompletions,
  toV1PathValidation,
  toV1Progression,
  toV1StoredEntity,
} from "./entities.ts";
import { toV1Export } from "./exports.ts";
import {
  toV1InviteStatus,
  toV1ReceivedCampaignInvite,
  toV1ReceivedCharacterInvite,
  toV1ReceivedRulesetInvite,
} from "./invites.ts";
import { toV1Notification } from "./notifications.ts";
import { toV1Page } from "./pages.ts";
import { toV1Rules } from "./rules.ts";
import {
  toV1RulesetPack,
  toV1RulesetPackImport,
  toV1RulesetPackPreview,
  toV1RulesetPackUpdate,
  toV1RulesetPackUpdatePreview,
} from "./rulesetPacks.ts";
import {
  toV1Ruleset,
  toV1RulesetChanges,
  toV1RulesetExtensions,
  toV1RulesetSettings,
  toV1RulesetSummary,
} from "./rulesets.ts";
import { toV1ShareLink } from "./sharing.ts";

/**
 * Version 1's translators: from what a service answers to v1's shape. Each is typed by the service it reads and by
 * v1's schema of its answer (`schemas/`), so an answer that changes inside the app stops its translator compiling
 * until v1's shape is kept. A new version copies the last, replacing only what changed (`const V2 = { ...V1, … }`),
 * and v1 keeps working untouched.
 */
export const V1 = {
  activity: toV1Activity,
  advancementPlan: toV1AdvancementPlan,
  advancementPlanAnswer: toV1AdvancementPlanAnswer,
  advancementSteps: toV1AdvancementSteps,
  attachment: toV1Attachment,
  campaign: toV1Campaign,
  campaignCharacter: toV1CampaignCharacter,
  campaignCharacterLink: toV1CampaignCharacterLink,
  campaignCharacterSummary: toV1CampaignCharacterSummary,
  campaignInvite: toV1CampaignInvite,
  campaignPlayer: toV1CampaignPlayer,
  campaignSummary: toV1CampaignSummary,
  character: toV1Character,
  characters: toV1Characters,
  contributor: toV1Contributor,
  contributors: toV1Contributors,
  creation: toV1Creation,
  creationOption: toV1CreationOption,
  entity: toV1Entity,
  entityGroup: toV1EntityGroup,
  entityLinks: toV1EntityLinks,
  entitySummary: toV1EntitySummary,
  entityTable: toV1EntityTable,
  export: toV1Export,
  importedCharacter: toV1ImportedCharacter,
  inventory: toV1Inventory,
  inventoryEntry: toV1InventoryEntry,
  inviteStatus: toV1InviteStatus,
  labeledModifiers: toV1LabeledModifiers,
  labeledRequirements: toV1LabeledRequirements,
  linkableCharacter: toV1LinkableCharacter,
  linkRoom: toV1LinkRoom,
  modifier: toV1Modifier,
  modifiers: toV1Modifiers,
  notification: toV1Notification,
  ownedEntity: toV1OwnedEntity,
  page: toV1Page,
  pathCompletions: toV1PathCompletions,
  pathValidation: toV1PathValidation,
  placement: toV1Placement,
  playerSlot: toV1PlayerSlot,
  progression: toV1Progression,
  receivedCampaignInvite: toV1ReceivedCampaignInvite,
  receivedCharacterInvite: toV1ReceivedCharacterInvite,
  receivedRulesetInvite: toV1ReceivedRulesetInvite,
  rules: toV1Rules,
  ruleset: toV1Ruleset,
  rulesetChanges: toV1RulesetChanges,
  rulesetExtensions: toV1RulesetExtensions,
  rulesetPack: toV1RulesetPack,
  rulesetPackImport: toV1RulesetPackImport,
  rulesetPackPreview: toV1RulesetPackPreview,
  rulesetPackUpdate: toV1RulesetPackUpdate,
  rulesetPackUpdatePreview: toV1RulesetPackUpdatePreview,
  rulesetSettings: toV1RulesetSettings,
  rulesetSummary: toV1RulesetSummary,
  shareLink: toV1ShareLink,
  stepOptions: toV1StepOptions,
  storedEntity: toV1StoredEntity,
};
