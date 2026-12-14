import type {
  DispositivoPareadoDto,
  DispositivoStatusDto,
  FilaDto,
  MesaDto,
  PassagemDto,
} from '@qflow/contracts';
import {
  CODIGO_SEGURO_ALFABETO,
  COR_SWATCH_KEYS,
  EXPORT_CSV_MAX_DIAS,
  isPinTrivial,
  type CorSwatchKey,
  type DispositivoTipo,
  type EventoSenhaTipo,
  type TemplateNichoKey,
} from '@qflow/domain';
import { buildCanonicalUnitPath } from '../../routes/canonical-paths.js';

export interface CanonicalUnitSurfaceLink {
  readonly key: 'totem' | 'mesa' | 'tv' | 'noc' | 'parear' | 'celular';
  readonly quickLabel: string;
  readonly label: string;
  readonly description: string;
  readonly path: string;
}

export function buildCanonicalUnitSurfaceLinks(
  orgSlug: string,
  unitSlug: string,
): readonly CanonicalUnitSurfaceLink[] {
  return [
    {
      key: 'totem',
      quickLabel: 'Totem de senha',
      label: 'Totem de senha',
      description: 'Tela de autoatendimento para emissão de senhas.',
      path: buildCanonicalUnitPath(orgSlug, unitSlug, 'totem'),
    },
    {
      key: 'mesa',
      quickLabel: 'Painel da Mesa',
      label: 'Painel da Mesa',
      description: 'Operação de mesas, consultórios, triagem e salas.',
      path: buildCanonicalUnitPath(orgSlug, unitSlug, 'mesa'),
    },
    {
      key: 'tv',
      quickLabel: 'TV de Salão',
      label: 'TV de Salão',
      description: 'Painel público da sala de espera com chamadas e mídia.',
      path: buildCanonicalUnitPath(orgSlug, unitSlug, 'tv'),
    },
    {
      key: 'noc',
      quickLabel: 'NOC Gerencial',
      label: 'NOC Gerencial',
      description: 'Monitoramento em tempo real do fluxo e indicadores.',
      path: buildCanonicalUnitPath(orgSlug, unitSlug, 'noc'),
    },
    {
      key: 'parear',
      quickLabel: 'Parear dispositivo',
      label: 'Parear dispositivo',
      description: 'Abra em um tablet, TV ou totem dedicado para gerar o código.',
      path: '/parear',
    },
    {
      key: 'celular',
      quickLabel: 'Acompanhamento celular',
      label: 'Acompanhamento no celular',
      description: 'Consulta pública da fila pelo cliente nesta Unidade.',
      path: buildCanonicalUnitPath(orgSlug, unitSlug),
    },
  ];
}

export type AdminTabKey = 'operacao' | 'filas_fluxo' | 'dispositivos_unidade';

export const DEVICE_OFFLINE_THRESHOLD_MS = 45_000;

export const QUEUE_ICON_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'HeartHandshake', label: 'Acolhimento (80+)' },
  { value: 'Accessibility', label: 'Acessibilidade / Prioridade' },
  { value: 'Users', label: 'Atendimento geral' },
  { value: 'FileText', label: 'Documentos / Laudos' },
  { value: 'FileCheck', label: 'Retirada pronta' },
  { value: 'Stethoscope', label: 'Consultório / Médico' },
  { value: 'FlaskConical', label: 'Exames / Laboratório' },
  { value: 'Pill', label: 'Farmácia' },
  { value: 'ShoppingBag', label: 'Vendas / Balcão' },
  { value: 'PackageCheck', label: 'Expedição / Entrega' },
  { value: 'CreditCard', label: 'Caixa / Pagamento' },
  { value: 'ClipboardList', label: 'Triagem / Cadastro' },
  { value: 'Clock', label: 'Agendados' },
  { value: 'ShieldCheck', label: 'Atendimento garantido' },
  { value: 'Briefcase', label: 'Empresarial' },
  { value: 'Building2', label: 'Institucional' },
  { value: 'Star', label: 'Preferencial' },
  { value: 'Wrench', label: 'Assistência técnica' },
];

export const EVENTO_TIPO_LABELS: Record<EventoSenhaTipo, string> = {
  emissao: 'Emissão',
  chamada: 'Chamada',
  rechamada: 'Rechamada',
  pulo: 'Pulo',
  reinsercao: 'Reinserção',
  encaminhamento: 'Encaminhamento',
  reencaminhamento: 'Reencaminhamento',
  conclusao: 'Conclusão',
  expiracao: 'Expiração',
  devolucao_pausa: 'Devolução por pausa',
  troca_atendente: 'Troca de atendente',
  encerramento_automatico: 'Encerramento automático',
};

export const DISPOSITIVO_TIPO_LABELS: Record<DispositivoTipo, string> = {
  totem: 'Totem de autoatendimento',
  tv: 'TV de salão',
  station: 'Estação compartilhada de Mesa',
  noc: 'NOC gerencial (somente leitura)',
};

export const TEMPLATE_NICHO_DESCRIPTIONS: Record<
  TemplateNichoKey,
  { titulo: string; resumo: string }
> = {
  saude: {
    titulo: 'Clínica médica e laboratório',
    resumo:
      'Fluxo em duas etapas (Recepção e Atendimento Clínico), Modo Privacidade LGPD ativo e rótulo Paciente.',
  },
  varejo: {
    titulo: 'Varejo, autopeças e distribuidoras',
    resumo:
      'Fluxo em três etapas (Vendas, Pagamento e Entrega), rótulos Balcão, Caixa e Expedição, e rótulo Cliente.',
  },
  direto: {
    titulo: 'Atendimento direto',
    resumo:
      'Etapa única direta (Mesa ou Guichê), sem encaminhamentos obrigatórios e rótulo Cidadão / Cliente.',
  },
};

export const TIMEZONE_OPTIONS_BR: readonly { value: string; label: string }[] = [
  { value: 'America/Sao_Paulo', label: 'Brasília / São Paulo (UTC-3)' },
  { value: 'America/Manaus', label: 'Manaus / Amazonas (UTC-4)' },
  { value: 'America/Cuiaba', label: 'Cuiabá / Mato Grosso (UTC-4)' },
  { value: 'America/Belem', label: 'Belém / Pará (UTC-3)' },
  { value: 'America/Fortaleza', label: 'Fortaleza / Nordeste (UTC-3)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco / Acre (UTC-5)' },
];

export function isMesaPinLocked(mesa: MesaDto, nowMs: number): boolean {
  if (!mesa.pin_bloqueada_ate) {
    return false;
  }
  const lockedUntil = Date.parse(mesa.pin_bloqueada_ate);
  return !Number.isNaN(lockedUntil) && lockedUntil > nowMs;
}

export function canReapplyNicheTemplate(params: {
  recepcaoAberta: boolean;
  passagensAtivas: readonly PassagemDto[];
}): { allowed: boolean; reason: string | null } {
  if (params.recepcaoAberta) {
    return {
      allowed: false,
      reason: 'Feche a recepção antes de reaplicar um Template de Nicho.',
    };
  }
  const hasActivePassagem = params.passagensAtivas.some(
    (p) => p.estado === 'esperando' || p.estado === 'em_atendimento',
  );
  if (hasActivePassagem) {
    return {
      allowed: false,
      reason:
        'Encerre ou conclua todas as Passagens esperando ou em atendimento antes de reaplicar.',
    };
  }
  return { allowed: true, reason: null };
}

export function sortFilasForAdmin(filas: readonly FilaDto[]): FilaDto[] {
  return [...filas].sort((a, b) => {
    if (a.obrigatoria !== b.obrigatoria) {
      return a.obrigatoria ? -1 : 1;
    }
    if (a.ativo !== b.ativo) {
      return a.ativo ? -1 : 1;
    }
    if (a.peso !== b.peso) {
      return b.peso - a.peso;
    }
    return a.prefixo.localeCompare(b.prefixo);
  });
}

export interface FilaFormInput {
  nome: string;
  prefixo: string;
  peso: number;
  sla_minutos: number | null;
  encaminha_por_padrao: boolean;
  descricao_curta: string | null;
  icone: string;
  cor_swatch: CorSwatchKey;
}

export function validateFilaForm(
  input: FilaFormInput,
  existingFilas: readonly FilaDto[],
  editingFila: FilaDto | null,
): string | null {
  if (!input.nome.trim()) {
    return 'Informe o nome da Fila.';
  }

  if (!editingFila) {
    const cleanPrefixo = input.prefixo.trim().toUpperCase();
    if (!/^[A-Z]{1,2}$/.test(cleanPrefixo)) {
      return 'O prefixo da Fila deve ter 1 ou 2 letras maiúsculas (A-Z).';
    }
    if (existingFilas.some((f) => f.prefixo === cleanPrefixo)) {
      return `Já existe uma Fila com o prefixo ${cleanPrefixo}.`;
    }
  }

  if (!Number.isInteger(input.peso) || input.peso < 1 || input.peso > 100) {
    return 'O peso da Fila deve ser um número inteiro entre 1 e 100.';
  }

  if (
    input.sla_minutos !== null &&
    (!Number.isInteger(input.sla_minutos) || input.sla_minutos < 1 || input.sla_minutos > 1440)
  ) {
    return 'O SLA deve ficar vazio (sem SLA) ou ser entre 1 e 1440 minutos.';
  }

  if (!(COR_SWATCH_KEYS as readonly string[]).includes(input.cor_swatch)) {
    return 'Selecione uma das 8 cores curadas WCAG AAA.';
  }

  // Mandatory legal precedence: peso(E) >= peso(P) >= 1
  if (editingFila?.prefixo === 'E') {
    const filaP = existingFilas.find((f) => f.prefixo === 'P');
    if (filaP && input.peso < filaP.peso) {
      return `A Fila E (80+) exige peso maior ou igual ao peso da Fila P (${filaP.peso}).`;
    }
  }
  if (editingFila?.prefixo === 'P') {
    const filaE = existingFilas.find((f) => f.prefixo === 'E');
    if (filaE && input.peso > filaE.peso) {
      return `A Fila P (60+) não pode ter peso maior que a Fila E (${filaE.peso}).`;
    }
  }

  return null;
}

export function validateAtendentePin(pin: string): string | null {
  if (!/^\d{4}$/.test(pin)) {
    return 'O PIN deve conter exatamente 4 dígitos numéricos.';
  }
  if (isPinTrivial(pin)) {
    return 'PIN muito previsível. Evite dígitos repetidos ou sequências como 1234 e 4321.';
  }
  return null;
}

export function validatePairingCode(rawCode: string): string | null {
  const code = rawCode.trim().toUpperCase();
  if (code.length !== 6) {
    return 'Informe o código de pareamento de 6 caracteres.';
  }
  for (const ch of code) {
    if (!CODIGO_SEGURO_ALFABETO.includes(ch)) {
      return `Caractere inválido no código (${ch}). Caracteres 0, O, 1, I e L não são usados.`;
    }
  }
  return null;
}

export function validateCsvDateRange(de: string, ate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
    return 'Informe as datas inicial e final no formato YYYY-MM-DD.';
  }
  const inicio = Date.parse(`${de}T00:00:00Z`);
  const fim = Date.parse(`${ate}T00:00:00Z`);
  if (Number.isNaN(inicio) || Number.isNaN(fim) || fim < inicio) {
    return 'A data final deve ser igual ou posterior à data inicial.';
  }
  const dias = Math.floor((fim - inicio) / 86_400_000) + 1;
  if (dias > EXPORT_CSV_MAX_DIAS) {
    return `O intervalo máximo para exportação CSV é de ${EXPORT_CSV_MAX_DIAS} dias.`;
  }
  return null;
}

export function isDeviceOnline(
  dispositivo: DispositivoPareadoDto,
  statusList: readonly DispositivoStatusDto[],
  nowMs: number,
): boolean {
  if (dispositivo.revogado_em) {
    return false;
  }
  const live = statusList.find((s) => s.dispositivo_id === dispositivo.id);
  const effectiveHeartbeat = live?.ultimo_heartbeat_em ?? dispositivo.ultimo_heartbeat_em;
  if (live && !live.online) {
    return false;
  }
  if (!effectiveHeartbeat) {
    return false;
  }
  const hbMs = Date.parse(effectiveHeartbeat);
  return !Number.isNaN(hbMs) && nowMs - hbMs <= DEVICE_OFFLINE_THRESHOLD_MS;
}

export function getUnitOperationalDateIso(nowMs: number, timeZone?: string): string {
  const date = new Date(nowMs);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    } catch {
      // Fallback to UTC date when timezone is invalid
    }
  }
  return date.toISOString().slice(0, 10);
}

export function slugifyName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
    .replace(/-+$/g, '');
}

export function formatIsoDateTimePtBr(iso: string | null): string {
  if (!iso) {
    return 'Sem registro';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Sem registro';
  }
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(date);
}
