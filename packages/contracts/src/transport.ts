import type {
  EmitirSenhaInput,
  EmitirSenhaResponse,
  EntrarPinInput,
  PreviewSenhaResponse,
} from './rest.js';
import type {
  SseStreamName,
  StreamEventMap,
  StreamSnapshotMap,
} from './sse.js';
import type {
  AtendenteDto,
  MesaDto,
  PassagemDto,
  UnidadeDto,
} from './entities.js';
import type {
  ExpedienteEncerramentoModo,
  ExpedienteStatus,
  ForcarPausaDesfecho,
} from '@qflow/domain';

export type TransportConnectionStatus =
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'revoked';

export interface StreamParamsMap {
  totem: { unidade_id: string };
  tv: { unidade_id: string; dispositivo_id?: string };
  station: { unidade_id: string };
  noc: { unidade_id: string };
  ticket: { token: string };
}

export interface StreamHandlers<K extends SseStreamName> {
  onSnapshot: (snapshot: StreamSnapshotMap[K]) => void;
  onEvent: (event: StreamEventMap[K]) => void;
  onStatusChange?: (status: TransportConnectionStatus) => void;
}

export interface StreamSubscription {
  close: () => void;
}

export interface IdempotentMutationOptions {
  idempotencyKey?: string;
}

/**
 * Shared production transport interface implemented identically by
 * `ApiRealtimeTransport` (REST + SSE) and `LocalDemoTransport` (`/demo`).
 * Strictly excludes demo-only controls (`DemoTransportControls`).
 */
export interface QueueTransport {
  connect<K extends SseStreamName>(
    stream: K,
    params: StreamParamsMap[K],
    handlers: StreamHandlers<K>,
  ): StreamSubscription;

  emitirSenha(
    unidadeId: string,
    input: EmitirSenhaInput,
    options?: IdempotentMutationOptions,
  ): Promise<EmitirSenhaResponse>;

  entrarPinMesa(
    unidadeId: string,
    mesaId: string,
    input: EntrarPinInput,
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }>;

  entrarMesa?(
    unidadeId: string,
    mesaId: string,
    input?: { confirmar_assumir?: boolean },
  ): Promise<{ mesa: MesaDto; atendente: AtendenteDto }>;

  sairMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }>;

  chamarProximo(
    unidadeId: string,
    mesaId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
    motivo: 'sla_urgency' | 'swrr';
  }>;

  previewSenha(
    unidadeId: string,
    mesaId: string,
    codigo: string,
  ): Promise<PreviewSenhaResponse>;

  chamarEspecifica(
    unidadeId: string,
    mesaId: string,
    passagemId: string,
  ): Promise<{
    passagem: PassagemDto;
    passagem_concluida_implicitamente: PassagemDto | null;
  }>;

  chamarNovamente(
    unidadeId: string,
    mesaId: string,
  ): Promise<{ passagem: PassagemDto; lembrar_pular: boolean }>;

  pularPassagem(
    unidadeId: string,
    mesaId: string,
    motivo?: string,
  ): Promise<{ passagem: PassagemDto }>;

  concluirPassagem(unidadeId: string, mesaId: string): Promise<{ passagem: PassagemDto }>;

  encaminharPassagem(
    unidadeId: string,
    mesaId: string,
    destinoId: string,
  ): Promise<{ passagem_concluida: PassagemDto; nova_passagem: PassagemDto }>;

  reencaminharPassagem(
    unidadeId: string,
    passagemId: string,
    novoDestinoId: string,
  ): Promise<{ passagem: PassagemDto }>;

  pausarMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }>;

  retomarMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }>;

  toggleRecepcao(
    unidadeId: string,
    recepcaoAberta: boolean,
    options?: { aberturaEmergencial?: boolean },
  ): Promise<{ unidade: UnidadeDto; expediente_status?: ExpedienteStatus }>;

  encerrarExpediente(
    unidadeId: string,
    modo: ExpedienteEncerramentoModo,
  ): Promise<{ recepcao_aberta: boolean }>;

  forcarPausaMesa(
    unidadeId: string,
    mesaId: string,
    desfecho?: ForcarPausaDesfecho,
    destinoId?: string,
  ): Promise<{ mesa: MesaDto }>;

  trocarAtendenteMesa(
    unidadeId: string,
    mesaId: string,
    novoAtendenteId: string,
  ): Promise<{ mesa: MesaDto }>;

  destravarPinMesa(unidadeId: string, mesaId: string): Promise<{ mesa: MesaDto }>;

  reinserirPassagem(unidadeId: string, passagemId: string): Promise<{ passagem: PassagemDto }>;
}
