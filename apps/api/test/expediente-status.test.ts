import { describe, expect, it } from 'vitest';
import { resolveEffectiveExpedienteStatus } from '../src/services/expediente-rollover.js';

describe('resolveEffectiveExpedienteStatus', () => {
  it('retorna encerrado no primeiro acesso (sem expediente e recepcao fechada)', () => {
    expect(resolveEffectiveExpedienteStatus(null, false)).toBe('encerrado');
  });

  it('retorna aberto quando nao ha registro ainda mas a recepcao ja esta aberta', () => {
    expect(resolveEffectiveExpedienteStatus(null, true)).toBe('aberto');
  });

  it('preserva o status explicito do expediente quando existe registro para o dia', () => {
    expect(resolveEffectiveExpedienteStatus({ status: 'aberto' }, false)).toBe('aberto');
    expect(resolveEffectiveExpedienteStatus({ status: 'aberto' }, true)).toBe('aberto');
    expect(resolveEffectiveExpedienteStatus({ status: 'drenando' }, false)).toBe('drenando');
    expect(resolveEffectiveExpedienteStatus({ status: 'encerrado' }, false)).toBe('encerrado');
    expect(resolveEffectiveExpedienteStatus({ status: 'encerrado' }, true)).toBe('encerrado');
  });
});
