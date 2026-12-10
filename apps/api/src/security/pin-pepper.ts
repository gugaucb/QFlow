import crypto from 'node:crypto';

const MIN_PEPPER_BYTES = 32;
const MAX_SMALLINT = 32767;

export interface PinPepperConfigInput {
  readonly currentPepper: string;
  readonly currentVersion: number;
  readonly previousPepper?: string;
  readonly previousVersion?: number;
}

export interface PinPepperEntry {
  readonly version: number;
  readonly pepper: string;
}

export interface PinPepperConfig {
  readonly current: PinPepperEntry;
  readonly previous?: PinPepperEntry;
}

export interface PinLookupCandidate {
  readonly pepperVersion: number;
  readonly hmac: string;
}

function assertValidPepper(pepper: string, label: string): void {
  if (Buffer.byteLength(pepper, 'utf8') < MIN_PEPPER_BYTES) {
    throw new Error(`${label} must be at least ${MIN_PEPPER_BYTES} bytes long`);
  }
}

function assertValidSmallintVersion(version: number, label: string): void {
  if (!Number.isInteger(version) || version < 1 || version > MAX_SMALLINT) {
    throw new Error(
      `${label} must be an integer between 1 and ${MAX_SMALLINT}`,
    );
  }
}

/** Validates and normalizes current and optional previous PIN peppers for zero-downtime rotation. */
export function createPinPepperConfig(
  input: PinPepperConfigInput,
): PinPepperConfig {
  assertValidPepper(input.currentPepper, 'QFLOW_PIN_PEPPER_CURRENT');
  assertValidSmallintVersion(input.currentVersion, 'QFLOW_PIN_PEPPER_VERSION');

  let previous: PinPepperEntry | undefined;
  if (input.previousPepper !== undefined && input.previousPepper !== '') {
    assertValidPepper(input.previousPepper, 'QFLOW_PIN_PEPPER_PREVIOUS');
    const prevVersion = input.previousVersion ?? input.currentVersion - 1;
    assertValidSmallintVersion(prevVersion, 'QFLOW_PIN_PEPPER_PREVIOUS_VERSION');
    if (prevVersion === input.currentVersion) {
      throw new Error(
        'QFLOW_PIN_PEPPER_PREVIOUS_VERSION must differ from QFLOW_PIN_PEPPER_VERSION',
      );
    }
    previous = {
      version: prevVersion,
      pepper: input.previousPepper,
    };
  }

  return {
    current: {
      version: input.currentVersion,
      pepper: input.currentPepper,
    },
    previous,
  };
}

/** Computes HMAC-SHA256(pepper, `${unidadeId}:${pin}`) as lowercase hex. */
export function computePinLookupHmac(
  pepper: string,
  unidadeId: string,
  pin: string,
): string {
  return crypto
    .createHmac('sha256', Buffer.from(pepper, 'utf8'))
    .update(`${unidadeId}:${pin}`, 'utf8')
    .digest('hex');
}

/** Computes the lookup HMAC using the active current PIN pepper. */
export function computeCurrentPinLookup(
  config: PinPepperConfig,
  unidadeId: string,
  pin: string,
): PinLookupCandidate {
  return {
    pepperVersion: config.current.version,
    hmac: computePinLookupHmac(config.current.pepper, unidadeId, pin),
  };
}

/** Returns lookup HMAC candidates ordered current-first, then previous when rotating. */
export function computeCandidatePinLookups(
  config: PinPepperConfig,
  unidadeId: string,
  pin: string,
): readonly PinLookupCandidate[] {
  const candidates: PinLookupCandidate[] = [
    computeCurrentPinLookup(config, unidadeId, pin),
  ];
  if (config.previous) {
    candidates.push({
      pepperVersion: config.previous.version,
      hmac: computePinLookupHmac(config.previous.pepper, unidadeId, pin),
    });
  }
  return candidates;
}
