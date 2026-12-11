import crypto from 'node:crypto';

const ARGON2_MEMORY_KIB = 19_456;
const ARGON2_PASSES = 2;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_SALT_LENGTH = 16;

interface NodeCryptoArgon2Params {
  message: string | Buffer;
  nonce: Buffer;
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
}

interface CryptoWithArgon2 {
  argon2(
    algorithm: 'argon2id',
    parameters: NodeCryptoArgon2Params,
    callback: (err: Error | null, derivedKey: Buffer) => void,
  ): void;
}

function deriveArgon2id(params: NodeCryptoArgon2Params): Promise<Buffer> {
  const argon2Fn = (crypto as unknown as Partial<CryptoWithArgon2>).argon2;
  if (typeof argon2Fn !== 'function') {
    throw new Error('Node crypto.argon2 (Argon2id) is unavailable in this runtime');
  }
  return new Promise((resolve, reject) => {
    argon2Fn('argon2id', params, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function toBase64NoPad(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/g, '');
}

function fromBase64NoPad(raw: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+$/.test(raw)) {
    return null;
  }
  const padLen = (4 - (raw.length % 4)) % 4;
  return Buffer.from(raw + '='.repeat(padLen), 'base64');
}

/**
 * Hashes a user password with Argon2id using OWASP interactive parameters
 * (m=19456 KiB, t=2, p=1) and returns a canonical PHC string.
 */
export async function hashPassword(plaintext: string): Promise<string> {
  const salt = crypto.randomBytes(ARGON2_SALT_LENGTH);
  const tag = await deriveArgon2id({
    message: plaintext,
    nonce: salt,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
  });

  return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${toBase64NoPad(salt)}$${toBase64NoPad(tag)}`;
}

/**
 * Verifies a plaintext password against a PHC Argon2id hash in constant time.
 * Returns false on mismatch or malformed stored hash.
 */
export async function verifyPassword(
  plaintext: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== '' || parts[1] !== 'argon2id') {
    return false;
  }

  const versionPart = parts[2];
  const paramsPart = parts[3];
  const saltPart = parts[4];
  const tagPart = parts[5];

  if (versionPart !== 'v=19' || !paramsPart || !saltPart || !tagPart) {
    return false;
  }

  const paramMatch = /^m=(\d+),t=(\d+),p=(\d+)$/.exec(paramsPart);
  if (!paramMatch) {
    return false;
  }

  const memory = Number(paramMatch[1]);
  const passes = Number(paramMatch[2]);
  const parallelism = Number(paramMatch[3]);
  if (
    !Number.isInteger(memory) ||
    memory < 1024 ||
    memory > 524_288 ||
    !Number.isInteger(passes) ||
    passes < 1 ||
    passes > 16 ||
    !Number.isInteger(parallelism) ||
    parallelism < 1 ||
    parallelism > 8
  ) {
    return false;
  }

  const salt = fromBase64NoPad(saltPart);
  const expectedTag = fromBase64NoPad(tagPart);
  if (!salt || !expectedTag || salt.length < 8 || expectedTag.length < 16 || expectedTag.length > 64) {
    return false;
  }

  const actualTag = await deriveArgon2id({
    message: plaintext,
    nonce: salt,
    memory,
    passes,
    parallelism,
    tagLength: expectedTag.length,
  });

  if (actualTag.length !== expectedTag.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualTag, expectedTag);
}
