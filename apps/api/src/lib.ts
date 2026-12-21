export {
  buildServer,
  PINO_REDACT_PATHS,
  type AppSecurityContext,
  type BuildServerOptions,
} from './server.js';
export {
  CORE_ENV_KEYS,
  EnvValidationError,
  coreEnvShape,
  parseEnv,
  type ApiEnv,
  type ParsedEnvWithExtensions,
} from './config/env.js';
export {
  collectModuleEnvSchema,
  parseEnvWithModules,
  validateQFlowModules,
} from './modules/compose.js';
export type {
  ModuleContext,
  QFlowModule,
  QFlowModuleMigration,
  QFlowModuleOrganizationHooks,
  QFlowModuleOutboxHandler,
  QFlowModuleRls,
  QFlowModuleStaticMount,
} from './modules/types.js';
export {
  assertLeastPrivilegeDbRole,
  createDatabaseRuntime,
  DatabasePrivilegeError,
  type DatabaseReadiness,
  type DatabaseRuntime,
  type ListenNotificationHandler,
  type QFlowDatabase,
} from './db/client.js';
export { generateUuidV7, qflowSchema } from './db/schema.js';
export {
  CORE_PUBLIC_TABLES,
  resolveDefaultMigrationsFolder,
  resolveDefaultRlsSqlPath,
  runMigrate,
  type MigrationSet,
  type RunMigrateOptions,
  type RunMigrateResult,
} from './cli/migrate.js';
export {
  createCsrfPreHandler,
} from './security/csrf.js';
export {
  getRouteConfig,
  registerRawBodySupport,
  type RouteRawBodyConfig,
} from './http/raw-body.js';
export {
  normalizeStaticUrlPrefix,
  registerStaticWebRoutes,
  type RegisterStaticWebRoutesOptions,
} from './routes/static-web.js';
export {
  ApiHttpError,
  createErrorEnvelope,
  createSuccessEnvelope,
  extractPgCode,
  fetchServerNow,
  mapDomainErrorStatus,
  toIsoString,
} from './http/error-envelope.js';
export {
  authenticateDevice,
  authenticateHuman,
  authenticateUnitActor,
  assertUnitAccess,
  assertUnitActorAccess,
  extractRawDeviceSecret,
  type AuthenticatedDevice,
  type AuthenticatedHuman,
  type AuthenticatedUnitActor,
} from './security/auth-guard.js';
export {
  createConviteService,
  type ConviteAtorSistema,
  type ConvitePapel,
  type ConviteService,
  type CreateConviteInput,
  type CreateConviteParams,
  type CreateConviteResult,
  type CreateConviteServiceOptions,
} from './services/convite.js';
export {
  createOrganizacaoService,
  ORGANIZACAO_CRIADA_EVENT_TYPE,
  type CreateOrganizacaoServiceOptions,
  type CreateOrganizationParams,
  type CreateOrganizationResult,
  type CriarOrganizacaoData,
  type OrganizacaoAfterCreateHook,
  type OrganizacaoAtor,
  type OrganizacaoAtorSistema,
  type OrganizacaoBeforeCreateHook,
  type OrganizacaoCriadaEvento,
  type OrganizacaoHookContext,
  type OrganizacaoHookRegistration,
  type OrganizacaoService,
} from './services/organizacao.js';
export {
  createOutboxService,
  type CreateOutboxServiceOptions,
  type NewOutboxEvent,
  type OutboxEvent,
  type OutboxHandler,
  type OutboxProcessOptions,
  type OutboxService,
  type OutboxStartOptions,
} from './services/outbox.js';
