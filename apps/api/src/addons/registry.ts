import type { FastifyInstance } from 'fastify';
import type { Knex } from 'knex';
import { installAddons, registerAddons, type Addon } from '@moonwitness/orm';
import { computeDesiredSchemaState } from '@moonwitness/orm';
import { manifest as baseAddon, initializeSuperadminPassword } from '@moonwitness/orm-base';
import { manifest as authAddon, createAuthService } from '@moonwitness/auth';
import { jobsManifest } from '@moonwitness/jobs';
import { SqlTelemetryStore } from '@moonwitness/orm-observability';
import { manifest as notificationAddon } from '@moonwitness/orm-notification';
import { manifest as workflowAddon } from '@moonwitness/orm-workflow';
import { manifest as organizationAddon } from '@moonwitness/orm-organization';
import { manifest as projectAddon } from '@moonwitness/orm-project';
import { manifest as crmAddon } from '@moonwitness/orm-crm';
import { manifest as salesAddon } from '@moonwitness/orm-sales';
import { manifest as subscriptionAddon } from '@moonwitness/orm-subscription';
import { manifest as integrationAddon } from '@moonwitness/orm-integration';
import { manifest as requestAddon } from '@moonwitness/orm-request';
import { manifest as knowledgeAddon } from '@moonwitness/orm-knowledge';
import {
  manifest as aiAddon,
  ensureAiJobHandlersRegistered,
  hasCompanyAccess,
  isValidAiMutation,
  recordAiAudit,
} from '@moonwitness/orm-ai';
import { manifest as a2aAddon } from '@moonwitness/orm-a2a';
import { manifest as storageAddon, type AttachmentStorage } from '@moonwitness/orm-storage';
import { whatsappManifest } from '@moonwitness/orm-whatsapp';
import { manifest as ispAddon } from '@moonwitness/orm-isp';
import { manifest as cloudAddon } from '@moonwitness/orm-cloud';
import { manifest as observabilityAddon } from '@moonwitness/orm-observability';
import { createAttachmentScanner, type AttachmentScanner } from '../whatsapp/clamav-scanner.js';
import type { createVideoPoster } from '../whatsapp/media-thumbnail.js';
import { checkWhatsAppGatewayVersion } from '../whatsapp/version-guard.js';
import { ensureResearchReviewWorkflow } from '../research-review-workflow.js';
import { API_SCHEMA_VERSION, waitForSchemaReady } from '../database/schema-state.js';
import { healthRoutes } from '../routes/health.routes.js';
import { authRoutes } from '../routes/auth.routes.js';
import { genericRoutes } from '../routes/generic.routes.js';
import { bootstrapRoutes } from '../routes/bootstrap.routes.js';
import { menuRegistry } from './action-menu-registry.js';
import { jobsRoutes } from '../routes/jobs.routes.js';
import { canAccess } from '../auth/policy.js';
import { getRecordRuleDomain } from '../auth/rules.js';
import { installCloudAgentEffect } from '../ai-corporation/cloud-agent-effect-setup.js';
import { ensureObservabilityCron, ensureObservabilityPruneJob } from './observability-setup.js';
import { workspaceRoutes } from '../routes/workspace.routes.js';
import { workspaceUiRoutes } from '../routes/workspace-ui.routes.js';

export interface ApiAddonRuntimeContext {
  db: Knex;
  observabilityIngestToken?: string;
  observabilityStoreOptions?: ConstructorParameters<typeof SqlTelemetryStore>[1];
  jwtSecret: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  loginRateMax: number;
  metricsToken?: string;
  attachmentStorage: AttachmentStorage;
  attachmentScanner?: AttachmentScanner | null;
  checkWhatsAppGateway?: () => Promise<boolean>;
  createVideoPoster?: typeof createVideoPoster;
  fetchContactAvatar?: typeof fetch;
  workspaceStatus?: import('../services/workspace-status.js').WorkspaceStatusRunner;
}

export interface ApiAddonExperimentMetadata {
  readonly flagKey: string;
  readonly expiresAt: string;
  readonly proposalId: string;
}

export interface ApiAddonModule {
  readonly name: string;
  readonly manifest?: Addon;
  readonly experimental?: ApiAddonExperimentMetadata;
  readonly postInstall?: (db: Knex) => Promise<void>;
  readonly registerRoutes?: (app: FastifyInstance, ctx: ApiAddonRuntimeContext) => Promise<void>;
}

/** Profile names and their associated addon names. */
export type AddonProfile = 'core' | 'commerce' | 'growth' | 'science' | 'sharia' | 'all';

const PROFILE_ADDONS: Record<AddonProfile, readonly string[]> = {
  core: [
    'workspace-status',
    'system-health',
    'base',
    'auth',
    'jobs',
    'integration',
    'whatsapp',
    'request',
    'notification',
    'organization',
    'project',
    'crm',
    'sales',
    'subscription',
    'workflow',
    'orm-storage',
  ],
  commerce: [
    'crm', 'sales', 'subscription', 'request', 'notification', 'workflow', 'isp',
  ],
  growth: [
    'ai', 'a2a', 'observability',
  ],
  science: [
    'knowledge', 'integration', 'cloud', 'a2a', 'ai',
  ],
  sharia: [
    'isp', 'cloud', 'integration', 'workflow',
  ],
  all: [
    'workspace-status',
    'system-health',
    'base',
    'auth',
    'jobs',
    'integration',
    'whatsapp',
    'request',
    'notification',
    'organization',
    'project',
    'crm',
    'sales',
    'subscription',
    'workflow',
    'knowledge',
    'orm-storage',
    'isp',
    'cloud',
    'ai',
    'a2a',
    'observability',
  ],
};

function resolveProfileAddons(profile: AddonProfile): readonly string[] {
  const normalized = profile.toLowerCase() as AddonProfile;
  if (!(normalized in PROFILE_ADDONS)) {
    throw new Error(`Unknown addon profile: ${profile}. Valid: core|commerce|growth|science|sharia|all`);
  }
  return PROFILE_ADDONS[normalized];
}

function filterAddonsByProfile(addons: readonly ApiAddonModule[], profile: AddonProfile): ApiAddonModule[] {
  const enabledNames = new Set(resolveProfileAddons(profile));
  return addons.filter((a) => enabledNames.has(a.name));
}

const API_ADDONS: readonly ApiAddonModule[] = [
  {
    name: 'system-health',
    async registerRoutes(app, ctx) {
      await app.register(healthRoutes, {
        metricsToken: ctx.metricsToken,
        checkWhatsAppGateway: ctx.checkWhatsAppGateway ?? (() => checkWhatsAppGatewayVersion()),
        checkObservability: async () =>
          new SqlTelemetryStore(ctx.db, {
            closeDb: false,
            ...ctx.observabilityStoreOptions,
          }).status(),
        checkAttachmentStorage: async () => {
          await ctx.attachmentStorage.checkReady?.();
          return true;
        },
      });
    },
  },
  {
    name: 'base',
    manifest: baseAddon,
    async registerRoutes(app, ctx) {
      await app.register(genericRoutes, {
        attachmentStorage: ctx.attachmentStorage,
      });
      await app.register(bootstrapRoutes, {
        activeAddons: API_ADDONS.map((a) => a.name),
      });
    },
  },
  {
    name: 'auth',
    manifest: authAddon,
    async registerRoutes(app, ctx) {
      await app.register(authRoutes, {
        authService: createAuthService({
          refreshTtlSeconds: ctx.refreshTtlSeconds,
          refreshTokenSecret: ctx.jwtSecret,
        }),
        accessTtlSeconds: ctx.accessTtlSeconds,
        loginRateMax: ctx.loginRateMax,
      });
    },
  },
  {
    name: 'jobs',
    manifest: jobsManifest,
    async registerRoutes(app) {
      await app.register(jobsRoutes);
    },
  },
  {
    name: 'integration',
    manifest: integrationAddon,
  },
  {
    name: 'whatsapp',
    manifest: whatsappManifest,
  },
  {
    name: 'request',
    manifest: requestAddon,
  },
  {
    name: 'notification',
    manifest: notificationAddon,
  },
  {
    name: 'organization',
    manifest: organizationAddon,
  },
  {
    name: 'project',
    manifest: projectAddon,
  },
  {
    name: 'crm',
    manifest: crmAddon,
  },
  {
    name: 'sales',
    manifest: salesAddon,
  },
  {
    name: 'subscription',
    manifest: subscriptionAddon,
  },
  {
    name: 'workflow',
    manifest: workflowAddon,
  },
  {
    name: 'knowledge',
    manifest: knowledgeAddon,
    async postInstall(db) {
      await ensureResearchReviewWorkflow(db);
    },
  },
  {
    name: 'orm-storage',
    manifest: storageAddon,
  },
  {
    name: 'isp',
    manifest: ispAddon,
  },
  {
    name: 'cloud',
    manifest: cloudAddon,
  },
  {
    name: 'ai',
    manifest: aiAddon,
    async postInstall() {
      ensureAiJobHandlersRegistered();
    },
  },
  {
    name: 'a2a',
    manifest: a2aAddon,
  },
  {
    name: 'workspace-status',
    async registerRoutes(app, ctx) {
      if (!ctx.workspaceStatus) return;
      await app.register(workspaceRoutes, { runner: ctx.workspaceStatus });
      await app.register(workspaceUiRoutes);
    },
  },
  {
    name: 'observability',
    manifest: observabilityAddon,
    async postInstall(db) {
      ensureObservabilityPruneJob(db);
      await ensureObservabilityCron(db);
    },
  },
];

export interface InstallApiAddonsOptions {
  /** Skip schema/seed DDL during boot when pre-deploy `db:migrate` has already run. */
  readonly skipBootMigrations?: boolean;
}

interface RawMenuDescriptor {
  id?: string;
  parentId?: string;
  label?: string;
  name?: string;
  icon?: string;
  sequence?: number;
  actionId?: string;
  model?: string;
  groups?: readonly string[];
  developmentOnly?: boolean;
}

function registerManifestMenu(addonName: string, menu: unknown, index: number): void {
  const descriptor = menu as RawMenuDescriptor;
  const id = descriptor.id ?? `${addonName}.${descriptor.model ?? index}`;
  menuRegistry.register({
    id,
    parentId: descriptor.parentId,
    label: descriptor.label ?? descriptor.name ?? id,
    icon: descriptor.icon,
    sequence: descriptor.sequence ?? (index + 1) * 10,
    actionId: descriptor.actionId,
    model: descriptor.model,
    groups: descriptor.groups,
    developmentOnly: descriptor.developmentOnly,
    addon: addonName,
  });
}

function syncAddonMenusToRegistry(manifests: readonly Addon[]): void {
  for (const manifest of manifests) {
    if (!manifest.menus) continue;
    for (const [index, menu] of manifest.menus.entries()) {
      registerManifestMenu(manifest.name, menu, index);
    }
  }
}

/** Resolve addons from MW_ENABLED_ADDONS env or default to 'core'. */
export function resolveEnabledAddons(): ApiAddonModule[] {
  const raw = (process.env.MW_ENABLED_ADDONS ?? 'core').trim().toLowerCase();
  const profiles = raw.split(',').map((p) => p.trim()) as AddonProfile[];
  const seen = new Set<string>();
  const combined: ApiAddonModule[] = [];
  for (const profile of profiles) {
    const profileAddons = filterAddonsByProfile(API_ADDONS, profile);
    for (const addon of profileAddons) {
      if (!seen.has(addon.name)) {
        seen.add(addon.name);
        combined.push(addon);
      }
    }
  }
  return combined;
}

export async function installApiAddons(
  db: Knex,
  superadminPassword: string | undefined,
  addons: readonly ApiAddonModule[] = resolveEnabledAddons(),
  installOptions: InstallApiAddonsOptions = {}
): Promise<void> {
  const manifests = addons
    .map((addon) => addon.manifest)
    .filter((manifest): manifest is Addon => manifest !== undefined);
  syncAddonMenusToRegistry(manifests);
  if (addons.some((addon) => addon.name === 'ai')) installCloudAgentEffect();
  const skipBootMigrations =
    installOptions.skipBootMigrations ?? process.env.SKIP_BOOT_MIGRATIONS === 'true';

  if (skipBootMigrations) {
    await registerAddons(db, manifests);
    return;
  }

  await installAddons(db, manifests);
  for (const addon of addons) {
    await addon.postInstall?.(db);
  }
  await initializeSuperadminPassword(superadminPassword);
}

/** Extract canonical addon manifests from resolved addons for use in workers. */
export function getApiAddonManifests(
  addons: readonly ApiAddonModule[] = resolveEnabledAddons()
): readonly Addon[] {
  return addons
    .map((addon) => addon.manifest)
    .filter((manifest): manifest is Addon => manifest !== undefined);
}

export async function registerApiAddons(
  db: Knex,
  addons: readonly ApiAddonModule[] = resolveEnabledAddons()
): Promise<void> {
  const manifests = getApiAddonManifests(addons);
  syncAddonMenusToRegistry(manifests);
  await registerAddons(db, manifests);
}

export async function bootstrapApiWorker(
  db: Knex,
  options: {
    addons?: readonly ApiAddonModule[];
    waitForSchema?: (desired: ReturnType<typeof computeDesiredSchemaState>) => Promise<void>;
  } = {}
): Promise<void> {
  const addons = options.addons ?? resolveEnabledAddons();
  const manifests = getApiAddonManifests(addons);
  const desired = computeDesiredSchemaState(manifests, API_SCHEMA_VERSION);
  if (options.waitForSchema) {
    await options.waitForSchema(desired);
  } else {
    await waitForSchemaReady(db, { desired });
  }
  await registerApiAddons(db, addons);
  if (addons.some((addon) => addon.name === 'ai')) {
    installCloudAgentEffect();
    ensureAiJobHandlersRegistered();
  }
  if (addons.some((addon) => addon.name === 'observability')) ensureObservabilityPruneJob(db);
}

export async function registerApiAddonRoutes(
  app: FastifyInstance,
  ctx: ApiAddonRuntimeContext,
  addons: readonly ApiAddonModule[] = resolveEnabledAddons()
): Promise<void> {
  const hostContext = {
    ...ctx,
    attachmentScanner:
      ctx.attachmentScanner === undefined ? createAttachmentScanner() : ctx.attachmentScanner,
    canAccess,
    getRecordRuleDomain,
    hasCompanyAccess,
    recordAudit: recordAiAudit,
    validateModelMutation: (model: string, payload: Record<string, unknown>, trx?: unknown) =>
      isValidAiMutation(model, payload, undefined, trx as Parameters<typeof isValidAiMutation>[3]),
  };
  for (const addon of addons) {
    if (addon.manifest?.httpPlugins) {
      for (const httpPlugin of addon.manifest.httpPlugins) {
        await app.register(httpPlugin as Parameters<FastifyInstance['register']>[0], hostContext);
      }
    }
    await addon.registerRoutes?.(app, ctx);
  }
}

/** Capabilities manifest for /.well-known/mw-capabilities */
export interface CapabilitiesManifest {
  readonly schemaVersion: '1.0.0';
  readonly service: 'mw-dock';
  readonly version: string;
  readonly profile: string;
  readonly enabledAddons: readonly string[];
  readonly availableAddons: readonly string[];
  readonly generatedAt: string;
}

export function generateCapabilitiesManifest(addons: readonly ApiAddonModule[] = resolveEnabledAddons()): CapabilitiesManifest {
  const enabledNames = addons.map((a) => a.name).sort();
  const availableNames = API_ADDONS.map((a) => a.name).sort();
  return {
    schemaVersion: '1.0.0',
    service: 'mw-dock',
    version: '1.0.0-rc.1',
    profile: (process.env.MW_ENABLED_ADDONS ?? 'core').trim(),
    enabledAddons: enabledNames,
    availableAddons: availableNames,
    generatedAt: new Date().toISOString(),
  };
}

export { API_ADDONS };