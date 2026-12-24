import type {
  AvaliacaoHorarioFuncionamento,
  ExpedienteStatus,
} from '@qflow/domain';

export type ControleExpedienteSituation =
  | 'aberto'
  | 'recepcao_pausada'
  | 'drenando'
  | 'encerrado'
  | 'encerrado_fora_horario'
  | 'fora_horario'
  | 'abertura_emergencial';

export type ControleExpedienteTone = 'ok' | 'warn' | 'error';

export interface ControleExpedientePrimaryAction {
  readonly kind: 'iniciar' | 'retomar' | 'reabrir' | 'emergencial';
  readonly label: string;
  readonly variant: 'primary' | 'secondary';
}

export interface ControleExpedienteSecondaryEmergencyAction {
  readonly kind: 'encerrar_emergencial';
  readonly label: string;
}

export interface ControleExpedienteState {
  readonly situation: ControleExpedienteSituation;
  readonly statusLabel: string;
  readonly statusTone: ControleExpedienteTone;
  readonly subtitle: string;
  readonly totemEmitting: boolean;
  readonly primaryAction: ControleExpedientePrimaryAction | null;
  readonly secondaryEmergencyAction: ControleExpedienteSecondaryEmergencyAction | null;
  readonly showEncerrarButton: boolean;
  readonly switchLabel: string;
  readonly switchDescription: string;
  readonly showEmergencyOperatingHoursBadge: boolean;
}

export interface ResolveControleExpedienteInput {
  readonly expedienteStatus: ExpedienteStatus;
  readonly recepcaoAberta: boolean;
  readonly aberturaEmergencial: boolean;
  readonly horarioEvaluation: AvaliacaoHorarioFuncionamento;
}

/**
 * Computes the complete presentation and available actions for the
 * "Controle do expediente" card from operational status, reception toggle,
 * emergency override, and local operating-hours evaluation.
 */
export function resolveControleExpedienteState({
  expedienteStatus,
  recepcaoAberta,
  aberturaEmergencial,
  horarioEvaluation,
}: ResolveControleExpedienteInput): ControleExpedienteState {
  const foraHorario =
    horarioEvaluation.configurado && !horarioEvaluation.dentroHorario;

  if (expedienteStatus === 'encerrado') {
    if (foraHorario) {
      return {
        situation: 'encerrado_fora_horario',
        statusLabel: 'Fora do horário · Expediente encerrado',
        statusTone: 'warn',
        subtitle:
          'O Totem está bloqueado fora do horário de funcionamento. Use a abertura emergencial se precisar atender agora.',
        totemEmitting: false,
        primaryAction: {
          kind: 'emergencial',
          label: 'Abertura emergencial',
          variant: 'primary',
        },
        secondaryEmergencyAction: null,
        showEncerrarButton: false,
        switchLabel: 'Recepção fechada',
        switchDescription:
          'Fora do horário configurado. Para atender agora use Abertura emergencial; ativar a recepção prepara a abertura automática no próximo horário.',
        showEmergencyOperatingHoursBadge: false,
      };
    }

    return {
      situation: 'encerrado',
      statusLabel: 'Expediente encerrado',
      statusTone: 'error',
      subtitle: horarioEvaluation.configurado
        ? 'O expediente está encerrado. Inicie o expediente para liberar a emissão de senhas no Totem dentro do horário configurado.'
        : 'O expediente está encerrado. Inicie o expediente para liberar a emissão de senhas no Totem.',
      totemEmitting: false,
      primaryAction: {
        kind: 'iniciar',
        label: 'Iniciar expediente',
        variant: 'primary',
      },
      secondaryEmergencyAction: null,
      showEncerrarButton: false,
      switchLabel: 'Recepção fechada',
      switchDescription:
        'Alterna a emissão de novas senhas no Totem preservando as senhas já emitidas.',
      showEmergencyOperatingHoursBadge: false,
    };
  }

  if (expedienteStatus === 'drenando') {
    return {
      situation: 'drenando',
      statusLabel: 'Drenando restantes',
      statusTone: 'warn',
      subtitle: foraHorario
        ? 'Entrada fechada e fora do horário de funcionamento. As mesas seguem finalizando as senhas restantes.'
        : 'Entrada fechada para novas senhas. As mesas seguem finalizando as senhas restantes.',
      totemEmitting: false,
      primaryAction: foraHorario
        ? {
            kind: 'emergencial',
            label: 'Abertura emergencial',
            variant: 'primary',
          }
        : {
            kind: 'retomar',
            label: 'Retomar expediente',
            variant: 'primary',
          },
      secondaryEmergencyAction: null,
      showEncerrarButton: true,
      switchLabel: 'Recepção fechada',
      switchDescription:
        'Entrada fechada para novas emissões enquanto as senhas restantes são concluídas.',
      showEmergencyOperatingHoursBadge: false,
    };
  }

  // expedienteStatus === 'aberto'
  if (foraHorario) {
    if (recepcaoAberta && aberturaEmergencial) {
      return {
        situation: 'abertura_emergencial',
        statusLabel: 'Abertura emergencial ativa',
        statusTone: 'warn',
        subtitle:
          'O Totem está liberado manualmente fora do horário de funcionamento até o encerramento da abertura emergencial ou virada do expediente.',
        totemEmitting: true,
        primaryAction: null,
        secondaryEmergencyAction: {
          kind: 'encerrar_emergencial',
          label: 'Encerrar abertura emergencial',
        },
        showEncerrarButton: true,
        switchLabel: 'Recepção aberta (emergencial)',
        switchDescription:
          'Desligar a recepção também desativa a abertura emergencial imediatamente.',
        showEmergencyOperatingHoursBadge: true,
      };
    }

    return {
      situation: 'fora_horario',
      statusLabel: 'Fora do horário',
      statusTone: 'warn',
      subtitle:
        'O Totem está fechado automaticamente fora do horário de funcionamento. Reabrirá no próximo período configurado ou via abertura emergencial.',
      totemEmitting: false,
      primaryAction: {
        kind: 'emergencial',
        label: 'Abertura emergencial',
        variant: 'secondary',
      },
      secondaryEmergencyAction: null,
      showEncerrarButton: true,
      switchLabel: recepcaoAberta
        ? 'Recepção programada (pausada fora do horário)'
        : 'Recepção fechada',
      switchDescription: recepcaoAberta
        ? 'A recepção está habilitada, mas o Totem permanece bloqueado até o próximo horário de funcionamento.'
        : 'Ative para habilitar a abertura automática no próximo horário ou use Abertura emergencial para atender agora.',
      showEmergencyOperatingHoursBadge: false,
    };
  }

  if (!recepcaoAberta) {
    return {
      situation: 'recepcao_pausada',
      statusLabel: 'Recepção pausada',
      statusTone: 'warn',
      subtitle:
        'O expediente está ativo, mas a emissão de novas senhas no Totem está pausada. As senhas já emitidas continuam sendo atendidas.',
      totemEmitting: false,
      primaryAction: {
        kind: 'reabrir',
        label: 'Reabrir recepção',
        variant: 'primary',
      },
      secondaryEmergencyAction: null,
      showEncerrarButton: true,
      switchLabel: 'Recepção fechada',
      switchDescription:
        'Alterna a emissão de novas senhas no Totem preservando as senhas já emitidas.',
      showEmergencyOperatingHoursBadge: false,
    };
  }

  return {
    situation: 'aberto',
    statusLabel: 'Expediente aberto',
    statusTone: 'ok',
    subtitle: horarioEvaluation.configurado
      ? 'Totem liberado para emissão de senhas dentro do horário de funcionamento configurado.'
      : 'Abertura e fechamento do Totem dependem exclusivamente deste controle operacional.',
    totemEmitting: true,
    primaryAction: null,
    secondaryEmergencyAction: null,
    showEncerrarButton: true,
    switchLabel: 'Recepção aberta',
    switchDescription:
      'Alterna a emissão de novas senhas no Totem preservando as senhas já emitidas.',
    showEmergencyOperatingHoursBadge: false,
  };
}
