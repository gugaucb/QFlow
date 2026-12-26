import { z } from 'zod';
import {
  ATENDENTE_AUTH_MODOS,
  CODIGO_SEGURO_ALFABETO,
  COR_SWATCH_KEYS,
  DISPOSITIVO_TIPOS,
  EVENTO_SENHA_TIPOS,
  EXPEDIENTE_ENCERRADO_POR,
  EXPEDIENTE_ENCERRAMENTO_MODOS,
  EXPEDIENTE_STATUS,
  FORCAR_PAUSA_DESFECHOS,
  MAX_PERIODOS_POR_DIA,
  MESA_STATUS,
  ORGANIZACAO_STATUS,
  PAREAMENTO_STATUS,
  PASSAGEM_ESTADOS,
  QFLOW_LOCALES,
  SWRR_ESCOPO_TIPOS,
  TEMPLATE_NICHO_KEYS,
  USUARIO_PAPEIS,
  isPinTrivial,
  validateHorariosFuncionamento,
  type HorariosFuncionamentoPorDia,
} from '@qflow/domain';

export const uuidSchema = z.string().uuid();
export const isoDateTimeSchema = z.string().datetime({ offset: true });
export const dataOperacionalSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: 'data_operacional deve estar no formato YYYY-MM-DD',
});
export const horaViradaSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, {
    message: 'hora_virada_expediente deve estar no formato HH:MM ou HH:MM:SS',
  });

export const horaMinutoSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Horario deve estar no formato HH:MM',
  });

export const periodoFuncionamentoSchema = z
  .object({
    inicio: horaMinutoSchema,
    fim: horaMinutoSchema,
  })
  .refine((p) => p.fim > p.inicio, {
    message: 'Horario de fim deve ser maior que o horario de inicio',
  });

export const horariosFuncionamentoPorDiaSchema = z
  .object({
    dom: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    seg: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    ter: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    qua: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    qui: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    sex: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
    sab: z.array(periodoFuncionamentoSchema).max(MAX_PERIODOS_POR_DIA),
  })
  .superRefine((val, ctx) => {
    const res = validateHorariosFuncionamento(val);
    if (!res.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error,
      });
    }
  })
  .transform((val): HorariosFuncionamentoPorDia => {
    const res = validateHorariosFuncionamento(val);
    return res.ok
      ? res.normalized
      : {
          dom: [...val.dom],
          seg: [...val.seg],
          ter: [...val.ter],
          qua: [...val.qua],
          qui: [...val.qui],
          sex: [...val.sex],
          sab: [...val.sab],
        };
  });

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SLUG_MIN_LENGTH = 2;
export const SLUG_MAX_LENGTH = 63;

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(SLUG_MIN_LENGTH, 'Slug deve ter entre 2 e 63 caracteres')
  .max(SLUG_MAX_LENGTH, 'Slug deve ter entre 2 e 63 caracteres')
  .regex(
    SLUG_PATTERN,
    'Slug deve conter apenas letras minusculas, numeros e hifens simples sem iniciar ou terminar com hifen',
  );

export const prefixoFilaSchema = z
  .string()
  .regex(/^[A-Z]{1,2}$/, 'Prefixo da Fila deve conter 1 ou 2 letras maiusculas (A-Z)');

export const pinEntradaSchema = z
  .string()
  .regex(/^\d{4}$/, 'PIN deve conter exatamente 4 digitos numericos');

export const pinNovoAtendenteSchema = pinEntradaSchema.refine((pin) => !isPinTrivial(pin), {
  message: 'PIN muito previsivel (PIN_TRIVIAL)',
});

const CODIGO_SEGURO_PATTERN = new RegExp(`^[${CODIGO_SEGURO_ALFABETO}]+$`);

export const codigoVerificadorSchema = z
  .string()
  .length(4)
  .regex(CODIGO_SEGURO_PATTERN, 'Codigo verificador invalido');

export const codigoPareamentoSchema = z
  .string()
  .length(6)
  .regex(CODIGO_SEGURO_PATTERN, 'Codigo de pareamento invalido');

export const dicionarioRotulosSchema = z.object({
  rotulo_pessoa: z.string().trim().min(1).max(60),
});

export const passagemEstadoSchema = z.enum(PASSAGEM_ESTADOS);
export const expedienteStatusSchema = z.enum(EXPEDIENTE_STATUS);
export const expedienteEncerramentoModoSchema = z.enum(EXPEDIENTE_ENCERRAMENTO_MODOS);
export const expedienteEncerradoPorSchema = z.enum(EXPEDIENTE_ENCERRADO_POR);
export const mesaStatusSchema = z.enum(MESA_STATUS);
export const organizacaoStatusSchema = z.enum(ORGANIZACAO_STATUS);
export const usuarioPapelSchema = z.enum(USUARIO_PAPEIS);
export const atendenteAuthModoSchema = z.enum(ATENDENTE_AUTH_MODOS);
export const dispositivoTipoSchema = z.enum(DISPOSITIVO_TIPOS);
export const pareamentoStatusSchema = z.enum(PAREAMENTO_STATUS);
export const swrrEscopoTipoSchema = z.enum(SWRR_ESCOPO_TIPOS);
export const templateNichoSchema = z.enum(TEMPLATE_NICHO_KEYS);
export const eventoSenhaTipoSchema = z.enum(EVENTO_SENHA_TIPOS);
export const forcarPausaDesfechoSchema = z.enum(FORCAR_PAUSA_DESFECHOS);
export const corSwatchSchema = z.enum(COR_SWATCH_KEYS);
export const qflowLocaleSchema = z.enum(QFLOW_LOCALES);
