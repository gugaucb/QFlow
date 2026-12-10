# Escalonamento por SWRR compartilhado sem dívida e balde de urgência SLA com precedência legal

A operação `chamarProximo` executa um **Smooth Weighted Round-Robin (SWRR)** compartilhado por escopo (**Unidade** na Etapa 1; **Destino** nas Etapas 2+) calculado apenas sobre as filas elegíveis (ativas no filtro da **Mesa** e com **Passagem** `esperando`), sem acumular dívida quando uma fila fica vazia. Havendo qualquer **Passagem** elegível com **SLA** estourado, um **balde de urgência** fura imediatamente o SWRR sem alterar seus saldos, desempatando primeiro pelo maior peso herdado da **Fila** (`E` 80+ > `P` 60+ > `G`/`R`) e depois pelo maior tempo excedido além do **SLA** (FIFO em empate).

## Considered Options

- **SWRR independente por Mesa ou ciclo com acúmulo de dívida**: Rejeitado porque múltiplas mesas livres chamariam rajadas de prioridades simultaneamente, e uma fila prioritária vazia por 40 minutos acumularia crédito que travaria o atendimento geral ao retornar.
- **Desempate de SLA estourado por tempo excedido absoluto (ignorando peso)**: Rejeitado por risco jurídico no Brasil (Estatuto da Pessoa Idosa — Lei 10.741/2003 e superprioridade 80+ da Lei 13.466/2017): em pico ou queda de convênio, uma senha Geral jamais pode furar automaticamente à frente de uma senha `E` (80+) ou `P` (60+) igualmente estourada.

## Consequences

- Filas obrigatórias `E` e `P` são blindadas no domínio (não excluíveis nem desativáveis, piso `peso(E) >= peso(P) >= 1`), e seu peso é herdado por todas as **Passagens** em etapas subsequentes.
- A atomicidade de `chamarProximo` exige trava transacional por escopo no banco (`SELECT ... FOR UPDATE` no estado do SWRR + `SKIP LOCKED` nas passagens candidatas).
