import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import type { ApiEnv } from '../config/env.js';
import type { AppSecurityContext } from '../server.js';
import type {
  OrganizacaoAfterCreateHook,
  OrganizacaoBeforeCreateHook,
} from '../services/organizacao.js';
import type { OutboxEvent } from '../services/outbox.js';

export interface QFlowModuleMigration {
  /** Folder containing Drizzle `meta/_journal.json` + SQL migrations. */
  readonly folder: string;
  /** Optional per-module migration ledger table. Defaults to a folder-derived name. */
  readonly table?: string;
}

export interface QFlowModuleRls {
  readonly sqlPath: string;
}

export interface QFlowModuleStaticMount {
  readonly rootDir: string;
  /** URL prefix; defaults to `/`. Must be unique across mounts. */
  readonly urlPrefix?: string;
  /** When true (default), unknown non-asset paths fall back to `index.html`. */
  readonly spaFallback?: boolean;
}

export interface QFlowModuleOrganizationHooks {
  readonly beforeCreate?: OrganizacaoBeforeCreateHook;
  readonly afterCreate?: OrganizacaoAfterCreateHook;
}

export type QFlowModuleOutboxHandler = (
  event: OutboxEvent,
  context: ModuleContext,
) => Promise<void> | void;

/**
 * Contract implemented by private/extension modules and mounted into `buildServer`.
 * The public core never imports any concrete module.
 */
export interface QFlowModule {
  readonly name: string;
  /** Additional environment variables validated together with the core env schema. */
  readonly envSchema?: z.ZodRawShape;
  readonly migrations?: QFlowModuleMigration;
  readonly rls?: QFlowModuleRls;
  readonly routes?: (
    app: FastifyInstance,
    context: ModuleContext,
  ) => Promise<void> | void;
  readonly staticMounts?: readonly QFlowModuleStaticMount[];
  readonly organization?: QFlowModuleOrganizationHooks;
  readonly outboxHandlers?: Readonly<Record<string, QFlowModuleOutboxHandler>>;
  readonly onStart?: (context: ModuleContext) => Promise<void> | void;
  readonly onStop?: (context: ModuleContext) => Promise<void> | void;
}

export interface ModuleContext extends AppSecurityContext {
  /** Core env plus any extra variables parsed from module `envSchema` declarations. */
  readonly env: ApiEnv & Readonly<Record<string, unknown>>;
  readonly module: {
    readonly name: string;
  };
}
