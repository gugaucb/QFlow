import type { PassagemEstado, TemplateNichoKey } from '@qflow/domain';

export type DemoTopTab = 'split' | 'visao1' | 'visao2' | 'visao3' | 'visao4';
export type DemoVisao1Mode = 'totem' | 'celular';
export type DemoVisao3Mode = 'noc' | 'tv';

export interface DemoSenhaOption {
  readonly senhaId: string;
  readonly codigo: string;
  readonly tokenPublico: string;
  readonly codigoVerificador: string;
  readonly estado: PassagemEstado;
  readonly filaNome: string;
}

export const TEMPLATE_NICHO_OPTIONS: readonly {
  readonly value: TemplateNichoKey;
  readonly label: string;
}[] = [
  { value: 'saude', label: 'Clínica' },
  { value: 'varejo', label: 'Varejo' },
  { value: 'direto', label: 'Direto' },
];
