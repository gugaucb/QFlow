import crypto from 'node:crypto';
import { resolveRotationPair } from './rotation.js';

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

/** Validates and normalizes current and optional previous PIN peppers for zero-downtime rotation. */
export function createPinPepperConfig(
  input: PinPepperConfigInput,
): PinPepperConfig {
  const resolved = resolveRotationPair({
    currentSecret: input.currentPepper,
    currentVersion: input.currentVersion,
    previousSecret: input.previousPepper,
    previousVersion: input.previousVersion,
    maxVersion: MAX_SMALLINT,
    currentSecretLabel: 'QFLOW_PIN_PEPPER_CURRENT',
    previousSecretLabel: 'QFLOW_PIN_PEPPER_PREVIOUS',
    currentVersionLabel: 'QFLOW_PIN_PEPPER_VERSION',
    previousVersionLabel: 'QFLOW_PIN_PEPPER_PREVIOUS_VERSION',
  });

  return {
    current: {
      version: resolved.currentVersion,
      pepper: resolved.currentSecret,
    },
    previous: resolved.previous
      ? {
          version: resolved.previous.version,
          pepper: resolved.previous.secret,
        }
      : undefined,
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
