import crypto from 'node:crypto';
import { z } from 'zod';

const AES_ALGORITHM = 'aes-256-gcm' as const;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const MIN_SECRET_BYTES = 32;
const HKDF_INFO = Buffer.from('qflow:tenant-secret:aes-256-gcm:v1', 'utf8');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantSecretError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantSecretError';
  }
}

export interface TenantSecretEnvelope {
  readonly v: 1;
  readonly alg: 'aes-256-gcm';
  readonly key_version: number;
  readonly iv: string;
  readonly auth_tag: string;
  readonly ciphertext: string;
}

export interface TenantKeyRingInput {
  readonly currentSecret: string;
  readonly currentVersion: number;
  readonly previousSecret?: string;
  readonly previousVersion?: number;
}

export interface TenantKeyRing {
  readonly currentVersion: number;
  readonly keysByVersion: ReadonlyMap<number, Buffer>;
}

const envelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal(AES_ALGORITHM),
  key_version: z.number().int().positive(),
  iv: z.string().min(1),
  auth_tag: z.string().min(1),
  ciphertext: z.string(),
});

function deriveAes256Key(secret: string, label: string): Buffer {
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new TenantSecretError(
      `${label} must be at least ${MIN_SECRET_BYTES} bytes long`,
    );
  }
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    Buffer.alloc(0),
    HKDF_INFO,
    32,
  );
  return Buffer.from(derived);
}

function assertValidVersion(version: number, label: string): void {
  if (!Number.isInteger(version) || version < 1) {
    throw new TenantSecretError(`${label} must be a positive integer`);
  }
}

function assertValidOrganizacaoId(organizacaoId: string): void {
  if (!UUID_PATTERN.test(organizacaoId)) {
    throw new TenantSecretError('organizacao_id must be a valid UUID');
  }
}

function buildAad(keyVersion: number, organizacaoId: string): Buffer {
  return Buffer.from(
    `qflow:tenant-secret:v1:${keyVersion}:${organizacaoId.toLowerCase()}`,
    'utf8',
  );
}

/** Creates an in-memory tenant keyring supporting active and optional previous key versions. */
export function createTenantKeyRing(input: TenantKeyRingInput): TenantKeyRing {
  assertValidVersion(input.currentVersion, 'currentVersion');
  const keys = new Map<number, Buffer>();
  keys.set(
    input.currentVersion,
    deriveAes256Key(input.currentSecret, 'QFLOW_TENANT_KEY_CURRENT'),
  );

  if (input.previousSecret !== undefined && input.previousSecret !== '') {
    const prevVersion = input.previousVersion ?? input.currentVersion - 1;
    assertValidVersion(prevVersion, 'previousVersion');
    if (prevVersion === input.currentVersion) {
      throw new TenantSecretError(
        'previousVersion must differ from currentVersion during key rotation',
      );
    }
    keys.set(
      prevVersion,
      deriveAes256Key(input.previousSecret, 'QFLOW_TENANT_KEY_PREVIOUS'),
    );
  }

  return {
    currentVersion: input.currentVersion,
    keysByVersion: keys,
  };
}

/** Encrypts a tenant-scoped secret with AES-256-GCM binding organizacao_id in AAD. */
export function encryptTenantSecret(
  keyRing: TenantKeyRing,
  organizacaoId: string,
  plaintext: string,
): TenantSecretEnvelope {
  assertValidOrganizacaoId(organizacaoId);
  const key = keyRing.keysByVersion.get(keyRing.currentVersion);
  if (!key) {
    throw new TenantSecretError('Current tenant encryption key is not configured');
  }

  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH_BYTES,
  });
  cipher.setAAD(buildAad(keyRing.currentVersion, organizacaoId));

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    v: 1,
    alg: AES_ALGORITHM,
    key_version: keyRing.currentVersion,
    iv: iv.toString('base64url'),
    auth_tag: authTag.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  };
}

/** Decrypts a tenant-scoped secret envelope, verifying auth tag and AAD organizacao_id. */
export function decryptTenantSecret(
  keyRing: TenantKeyRing,
  organizacaoId: string,
  envelope: TenantSecretEnvelope,
): string {
  assertValidOrganizacaoId(organizacaoId);
  const parsed = envelopeSchema.safeParse(envelope);
  if (!parsed.success) {
    throw new TenantSecretError('Invalid tenant secret envelope format');
  }

  const key = keyRing.keysByVersion.get(parsed.data.key_version);
  if (!key) {
    throw new TenantSecretError(
      `Unknown tenant encryption key_version: ${parsed.data.key_version}`,
    );
  }

  const iv = Buffer.from(parsed.data.iv, 'base64url');
  const authTag = Buffer.from(parsed.data.auth_tag, 'base64url');
  const ciphertext = Buffer.from(parsed.data.ciphertext, 'base64url');

  if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
    throw new TenantSecretError('Malformed tenant secret IV or auth tag length');
  }

  try {
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAAD(buildAad(parsed.data.key_version, organizacaoId));
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return plaintext.toString('utf8');
  } catch {
    throw new TenantSecretError(
      'Failed to decrypt tenant secret: authentication tag or AAD mismatch',
    );
  }
}

/** Serializes a tenant secret envelope to a compact JSON string. */
export function serializeTenantSecretEnvelope(
  envelope: TenantSecretEnvelope,
): string {
  return JSON.stringify(envelope);
}

/** Parses and validates a serialized tenant secret envelope JSON string. */
export function parseTenantSecretEnvelope(raw: string): TenantSecretEnvelope {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new TenantSecretError('Tenant secret envelope is not valid JSON');
  }

  const parsed = envelopeSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new TenantSecretError('Tenant secret envelope failed schema validation');
  }
  return parsed.data;
}
