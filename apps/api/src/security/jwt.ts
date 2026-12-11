import crypto from 'node:crypto';
import { USUARIO_PAPEIS, type UsuarioPapel } from '@qflow/domain';

export const ACCESS_TOKEN_TTL_SECONDS = 900;
const JWT_ISSUER = 'qflow-api' as const;
const ENCODED_JWT_HEADER = Buffer.from(
  JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  'utf8',
).toString('base64url');
const VALID_PAPEIS = new Set<string>(USUARIO_PAPEIS);

export interface AccessTokenClaims {
  readonly sub: string;
  readonly papel: UsuarioPapel;
  readonly organizacao_id: string | null;
  readonly sessao_id: string;
  readonly iat: number;
  readonly exp: number;
  readonly iss: typeof JWT_ISSUER;
  readonly jti: string;
}

export interface SignAccessTokenInput {
  readonly sub: string;
  readonly papel: UsuarioPapel;
  readonly organizacao_id: string | null;
  readonly sessao_id: string;
}

function computeHs256Signature(secret: string, signingInput: string): Buffer {
  return crypto
    .createHmac('sha256', Buffer.from(secret, 'utf8'))
    .update(signingInput, 'utf8')
    .digest();
}

/** Signs a 15-minute HS256 JWT access token for human API authentication. */
export function signAccessToken(
  secret: string,
  input: SignAccessTokenInput,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const claims: AccessTokenClaims = {
    sub: input.sub,
    papel: input.papel,
    organizacao_id: input.organizacao_id,
    sessao_id: input.sessao_id,
    iat: nowSeconds,
    exp: nowSeconds + ACCESS_TOKEN_TTL_SECONDS,
    iss: JWT_ISSUER,
    jti: crypto.randomUUID(),
  };

  const encodedPayload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signingInput = `${ENCODED_JWT_HEADER}.${encodedPayload}`;
  const signature = computeHs256Signature(secret, signingInput).toString('base64url');
  return `${signingInput}.${signature}`;
}

/** Verifies an HS256 JWT access token signature, algorithm, issuer, and expiration. */
export function verifyAccessToken(
  secret: string,
  token: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AccessTokenClaims | null {
  const segments = token.split('.');
  if (segments.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = segments;
  if (!headerPart || !payloadPart || !signaturePart) {
    return null;
  }

  let header: unknown;
  try {
    header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (
    typeof header !== 'object' ||
    header === null ||
    (header as { alg?: unknown }).alg !== 'HS256' ||
    (header as { typ?: unknown }).typ !== 'JWT'
  ) {
    return null;
  }

  const expectedSig = computeHs256Signature(secret, `${headerPart}.${payloadPart}`);
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signaturePart, 'base64url');
  } catch {
    return null;
  }

  if (
    actualSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(actualSig, expectedSig)
  ) {
    return null;
  }

  let rawClaims: unknown;
  try {
    rawClaims = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  if (typeof rawClaims !== 'object' || rawClaims === null) {
    return null;
  }

  const claims = rawClaims as Partial<AccessTokenClaims>;
  if (
    claims.iss !== JWT_ISSUER ||
    typeof claims.sub !== 'string' ||
    claims.sub.length === 0 ||
    typeof claims.sessao_id !== 'string' ||
    claims.sessao_id.length === 0 ||
    typeof claims.jti !== 'string' ||
    typeof claims.papel !== 'string' ||
    !VALID_PAPEIS.has(claims.papel) ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number' ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= nowSeconds
  ) {
    return null;
  }

  if (
    claims.organizacao_id !== null &&
    typeof claims.organizacao_id !== 'string'
  ) {
    return null;
  }

  return claims as AccessTokenClaims;
}
