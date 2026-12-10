import { describe, expect, it } from 'vitest';
import {
  TenantSecretError,
  createTenantKeyRing,
  decryptTenantSecret,
  encryptTenantSecret,
  parseTenantSecretEnvelope,
  serializeTenantSecretEnvelope,
} from '../src/security/tenant-secret.js';
import {
  computeCandidatePinLookups,
  computeCurrentPinLookup,
  createPinPepperConfig,
} from '../src/security/pin-pepper.js';

const ORG_A = '0195a3c0-0000-7000-8000-000000000001';
const ORG_B = '0195a3c0-0000-7000-8000-000000000002';
const UNIDADE_1 = '0195a3c0-0000-7000-8000-000000000010';
const UNIDADE_2 = '0195a3c0-0000-7000-8000-000000000020';

const KEY_V1 = 'tenant-key-v1-must-be-at-least-32-bytes-long!';
const KEY_V2 = 'tenant-key-v2-must-be-at-least-32-bytes-long!';

const PEPPER_V1 = 'pin-pepper-v1-must-be-at-least-32-bytes-long!';
const PEPPER_V2 = 'pin-pepper-v2-must-be-at-least-32-bytes-long!';

function flipFirstCharBase64Url(input: string): string {
  const buf = Buffer.from(input, 'base64url');
  buf[0] = (buf[0] ?? 0) ^ 0x01;
  return buf.toString('base64url');
}

describe('tenant-secret AES-256-GCM with AAD organizacao_id', () => {
  it('encrypts and decrypts round-trip with random 12-byte IV and 16-byte auth tag', () => {
    const keyRing = createTenantKeyRing({
      currentSecret: KEY_V1,
      currentVersion: 1,
    });

    const plaintext = 'segredo-integracao-webhook-xyz';
    const env1 = encryptTenantSecret(keyRing, ORG_A, plaintext);
    const env2 = encryptTenantSecret(keyRing, ORG_A, plaintext);

    expect(env1.v).toBe(1);
    expect(env1.alg).toBe('aes-256-gcm');
    expect(env1.key_version).toBe(1);
    expect(Buffer.from(env1.iv, 'base64url')).toHaveLength(12);
    expect(Buffer.from(env1.auth_tag, 'base64url')).toHaveLength(16);
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);

    expect(decryptTenantSecret(keyRing, ORG_A, env1)).toBe(plaintext);
    expect(decryptTenantSecret(keyRing, ORG_A, env2)).toBe(plaintext);
  });

  it('serializes and parses envelope cleanly', () => {
    const keyRing = createTenantKeyRing({
      currentSecret: KEY_V1,
      currentVersion: 1,
    });
    const envelope = encryptTenantSecret(keyRing, ORG_A, 'valor-confidencial');
    const serialized = serializeTenantSecretEnvelope(envelope);
    const parsed = parseTenantSecretEnvelope(serialized);

    expect(parsed).toEqual(envelope);
    expect(decryptTenantSecret(keyRing, ORG_A, parsed)).toBe('valor-confidencial');
  });

  it('fails immediately on cross-tenant decryption when organizacao_id in AAD diverges', () => {
    const keyRing = createTenantKeyRing({
      currentSecret: KEY_V1,
      currentVersion: 1,
    });
    const envelope = encryptTenantSecret(keyRing, ORG_A, 'segredo-org-a');

    expect(() => decryptTenantSecret(keyRing, ORG_B, envelope)).toThrow(TenantSecretError);
  });

  it('fails immediately if auth_tag, ciphertext, or key_version is tampered', () => {
    const keyRing = createTenantKeyRing({
      currentSecret: KEY_V1,
      currentVersion: 1,
    });
    const envelope = encryptTenantSecret(keyRing, ORG_A, 'segredo-integro');

    expect(() =>
      decryptTenantSecret(keyRing, ORG_A, {
        ...envelope,
        auth_tag: flipFirstCharBase64Url(envelope.auth_tag),
      }),
    ).toThrow(TenantSecretError);

    expect(() =>
      decryptTenantSecret(keyRing, ORG_A, {
        ...envelope,
        ciphertext: flipFirstCharBase64Url(envelope.ciphertext),
      }),
    ).toThrow(TenantSecretError);

    expect(() =>
      decryptTenantSecret(keyRing, ORG_A, {
        ...envelope,
        key_version: 99,
      }),
    ).toThrow(TenantSecretError);
  });

  it('supports zero-downtime key_version rotation and rejects retired keys', () => {
    const ringV1 = createTenantKeyRing({
      currentSecret: KEY_V1,
      currentVersion: 1,
    });
    const encryptedUnderV1 = encryptTenantSecret(ringV1, ORG_A, 'dado-antes-rotacao');

    const ringRotated = createTenantKeyRing({
      currentSecret: KEY_V2,
      currentVersion: 2,
      previousSecret: KEY_V1,
      previousVersion: 1,
    });

    expect(decryptTenantSecret(ringRotated, ORG_A, encryptedUnderV1)).toBe('dado-antes-rotacao');

    const encryptedUnderV2 = encryptTenantSecret(ringRotated, ORG_A, 'dado-pos-rotacao');
    expect(encryptedUnderV2.key_version).toBe(2);
    expect(decryptTenantSecret(ringRotated, ORG_A, encryptedUnderV2)).toBe('dado-pos-rotacao');

    const ringV2Only = createTenantKeyRing({
      currentSecret: KEY_V2,
      currentVersion: 2,
    });
    expect(() => decryptTenantSecret(ringV2Only, ORG_A, encryptedUnderV1)).toThrow(
      TenantSecretError,
    );
  });

  it('rejects keys shorter than 32 bytes', () => {
    expect(() =>
      createTenantKeyRing({
        currentSecret: 'short-key',
        currentVersion: 1,
      }),
    ).toThrow(TenantSecretError);

    expect(() =>
      createTenantKeyRing({
        currentSecret: KEY_V2,
        currentVersion: 2,
        previousSecret: 'short-prev',
        previousVersion: 1,
      }),
    ).toThrow(TenantSecretError);
  });
});

describe('pin-pepper HMAC lookup & rotation', () => {
  it('produces 64-char hex HMAC scoped by unidade_id', () => {
    const config = createPinPepperConfig({
      currentPepper: PEPPER_V1,
      currentVersion: 1,
    });

    const lookup1 = computeCurrentPinLookup(config, UNIDADE_1, '4829');
    const lookup2 = computeCurrentPinLookup(config, UNIDADE_2, '4829');

    expect(lookup1.pepperVersion).toBe(1);
    expect(lookup1.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(lookup1.hmac).not.toBe(lookup2.hmac);
  });

  it('returns current only without previous, and both current + previous during rotation', () => {
    const single = createPinPepperConfig({
      currentPepper: PEPPER_V1,
      currentVersion: 1,
    });
    expect(computeCandidatePinLookups(single, UNIDADE_1, '4829')).toHaveLength(1);

    const rotated = createPinPepperConfig({
      currentPepper: PEPPER_V2,
      currentVersion: 2,
      previousPepper: PEPPER_V1,
      previousVersion: 1,
    });
    const candidates = computeCandidatePinLookups(rotated, UNIDADE_1, '4829');
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.pepperVersion).toBe(2);
    expect(candidates[1]?.pepperVersion).toBe(1);
    expect(candidates[0]?.hmac).not.toBe(candidates[1]?.hmac);
  });

  it('rejects peppers shorter than 32 bytes or duplicate rotation versions', () => {
    expect(() =>
      createPinPepperConfig({
        currentPepper: 'too-short',
        currentVersion: 1,
      }),
    ).toThrow();

    expect(() =>
      createPinPepperConfig({
        currentPepper: PEPPER_V2,
        currentVersion: 1,
        previousPepper: PEPPER_V1,
        previousVersion: 1,
      }),
    ).toThrow();
  });
});
