export const MIN_CRYPTO_SECRET_BYTES = 32;

export interface RotationPairInput {
  readonly currentSecret: string;
  readonly currentVersion: number;
  readonly previousSecret?: string;
  readonly previousVersion?: number;
  readonly maxVersion?: number;
  readonly currentSecretLabel: string;
  readonly previousSecretLabel: string;
  readonly currentVersionLabel: string;
  readonly previousVersionLabel: string;
}

export interface ResolvedRotationPair {
  readonly currentSecret: string;
  readonly currentVersion: number;
  readonly previous?: {
    readonly secret: string;
    readonly version: number;
  };
}

/**
 * Validates >= 32-byte key/pepper entropy and non-colliding integer rotation versions.
 */
export function resolveRotationPair(
  input: RotationPairInput,
  onError: (message: string) => Error = (msg) => new Error(msg),
): ResolvedRotationPair {
  const maxVer = input.maxVersion ?? Number.MAX_SAFE_INTEGER;

  if (Buffer.byteLength(input.currentSecret, 'utf8') < MIN_CRYPTO_SECRET_BYTES) {
    throw onError(
      `${input.currentSecretLabel} must be at least ${MIN_CRYPTO_SECRET_BYTES} bytes long`,
    );
  }
  if (
    !Number.isInteger(input.currentVersion) ||
    input.currentVersion < 1 ||
    input.currentVersion > maxVer
  ) {
    throw onError(
      `${input.currentVersionLabel} must be an integer between 1 and ${maxVer}`,
    );
  }

  if (input.previousSecret === undefined || input.previousSecret === '') {
    return {
      currentSecret: input.currentSecret,
      currentVersion: input.currentVersion,
    };
  }

  if (Buffer.byteLength(input.previousSecret, 'utf8') < MIN_CRYPTO_SECRET_BYTES) {
    throw onError(
      `${input.previousSecretLabel} must be at least ${MIN_CRYPTO_SECRET_BYTES} bytes long`,
    );
  }

  const prevVersion = input.previousVersion ?? input.currentVersion - 1;
  if (
    !Number.isInteger(prevVersion) ||
    prevVersion < 1 ||
    prevVersion > maxVer ||
    prevVersion === input.currentVersion
  ) {
    throw onError(
      `${input.previousVersionLabel} must be an integer between 1 and ${maxVer} and differ from ${input.currentVersionLabel}`,
    );
  }

  return {
    currentSecret: input.currentSecret,
    currentVersion: input.currentVersion,
    previous: {
      secret: input.previousSecret,
      version: prevVersion,
    },
  };
}
