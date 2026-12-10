import type { TemplateNichoKey } from '@qflow/domain';
import type { EmitirSenhaResponse } from './rest.js';

/**
 * Demo-only transport controls isolated from `QueueTransport` so production
 * bundles never import or expose demonstration actions.
 */
export interface DemoTransportControls {
  emitirSenhaTeste(filaId?: string): Promise<EmitirSenhaResponse>;
  resetarCenario(template?: TemplateNichoKey): Promise<void>;
  trocarTemplateDemo(template: TemplateNichoKey): Promise<void>;
}
