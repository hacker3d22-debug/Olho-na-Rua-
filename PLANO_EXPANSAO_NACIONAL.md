# Planos de Expansão Nacional — Olho na Rua

> Documento de planejamento modular com **3 planos independentes** para evolução estratégica do projeto em escala estadual e nacional.  
> Cada plano pode ser implementado de forma isolada, marcando `[x]` conforme cada etapa for concluída e validada.

---

## Visão Geral e Sinergia entre os Planos

| Plano | Foco Principal | Dependência de Blaze / Cloud Functions | Impacto no Código Atual |
| :--- | :--- | :--- | :--- |
| **Plano A** | Relatórios Executivos por Estado e Cidade (`/state_stats/{uf}` + SLA) | Opcional para testes; **recomendado** para agregação automática em escala | `types/report.ts`, `storageService.ts`, `adminService.ts`, `AdminDashboardModal.tsx`, `firestore.rules`, `functions/` |
| **Plano B** | Governança Multi-Nível (`state_admin` por UF + RBAC Hierárquico) | **Não depende** (funciona 100% via Firestore + Rules + RBAC) | `types/report.ts`, `adminService.ts`, `firestore.rules`, `App.tsx`, `AdminDashboardModal.tsx` |
| **Plano C** | Anúncios e Impulsionamento em 4 Camadas (Bairro → Cidade → Estado → Nacional) | Opcional para entrega/segmentação; **recomendado** para impressões/cliques anti-fraude | `types/report.ts`, `adminService.ts`, `firestore.rules`, `App.tsx`, `AdminDashboardModal.tsx`, `functions/` |

> **Observação de arquitetura:** Embora independentes, os planos **A** e **B** compartilham o conceito de UF (`cityState` / `stateUF`) nas regras de segurança e estatísticas. Se o **Plano C** for implantado após o **Plano B**, o `state_admin` também poderá gerenciar anúncios do próprio estado com segurança.

---

## PLANO A — Inteligência e Relatórios Avançados por Estado e Cidade

> **Objetivo:** Dar ao Administrador Central (e futuramente aos Admins Estaduais) visão analítica profunda sobre os maiores problemas por estado, principais problemas em cada estado/cidade e tempo de resolução comparativo (média e faixas de SLA), **sem varrer a coleção `/reports` no navegador**.

- [x] **PLANO A CONCLUÍDO**

### Etapas do Plano A

- [x] **Etapa A.1 — Enriquecer `/city_stats/{cityId}` com metadados geográficos e métricas de SLA**
  - **Arquivos:** `src/types/report.ts`, `src/services/storageService.ts`, `firestore.rules`, `functions/src/index.ts`.
  - **O que fazer:**
    - Adicionar aos documentos de `/city_stats/{cityId}` os campos `cityName`, `stateUF` (UF em maiúsculo, ex.: `'SP'`), `categoryResolvedCounts` e `categoryResolutionDays` (permitindo calcular o tempo médio de resolução *por categoria* dentro de cada cidade).
    - Adicionar faixas de distribuição de resolução (`resolutionBuckets`: `under24h`, `days1to7`, `days7to30`, `over30d`) para evitar distorção causada por média simples quando há poucos casos muito antigos.
    - Atualizar a validação `isValidCityStats` em `firestore.rules` e o backfill em `rebuildCityStatsFromCloud` + `syncCityStatsOnReportWrite`.

- [x] **Etapa A.2 — Criar coleção agregada estadual `/state_stats/{uf}` (máx. 27 documentos)**
  - **Arquivos:** `src/types/report.ts`, `src/services/storageService.ts`, `firestore.rules`, `functions/src/index.ts`.
  - **O que fazer:**
    - Criar `StateStatsDocument` contendo: `uf`, `stateName`, `activeCitiesCount`, `total`, `openCount`, `awaitingCount`, `resolvedCount`, `totalResolutionDays`, `resolutionBuckets`, `categoryTotalCounts`, `categoryOpenCounts`, `categoryResolvedCounts`, `categoryResolutionDays` e `updatedAt`.
    - Configurar regras em `/state_stats/{uf}` no `firestore.rules`: leitura (`get`, `list`) restrita a `super_admin` (e `state_admin` na sua UF, se Plano B estiver ativo) — ou leitura pública apenas agregada se houver ranking cívico público sem PII.
    - Atualizar `syncCityStatsOnReportWrite` (e criar rotina `rebuildStateStatsFromCities(uf)` / `syncStateStatsOnCityStatsWrite` + `rebuildStateStats`) para manter o documento estadual sincronizado automaticamente a cada criação/resolução/exclusão de relato.

- [x] **Etapa A.3 — Camada de consulta e inteligência comparativa (`src/services/adminService.ts`)**
  - **O que fazer:**
    - Implementar `getStateStatsOverview(access)` lendo os até 27 documentos de `/state_stats` (custo fixo e mínimo), com fallback automático agrupando `/city_stats` caso `/state_stats` ainda não tenha sido populado.
    - Implementar `getCitiesAnalyticsByState(uf, access)` usando `where('stateUF', '==', uf)` + `orderBy('total', 'desc')` + paginação por cursor para navegar por todas as cidades de um estado.
    - Implementar utilitário de **exportação CSV** (`exportAnalyticsCsv`) para baixar relatórios executivos por estado, cidade e categoria.

- [x] **Etapa A.4 — Painel Executivo Estadual e Comparativo no Admin (`src/components/AdminDashboardModal.tsx`)**
  - **O que fazer:**
    - Expandir a aba **Analytics & Bairros** com navegação em 3 níveis (**Brasil [27 UFs] → Estado [UF] → Cidade**):
      - Ranking nacional de estados (volume total, taxa de resolução %, tempo médio e distribuição nas faixas de SLA);
      - Gráfico/tabela de **principais problemas por estado** e **tempo médio de resolução por categoria** em cada estado;
      - Tabela ranqueada das **cidades dentro do estado selecionado** (mais ocorrências, mais rápidas/lentas na resolução e bairro mais crítico de cada município);
      - Botão **"Exportar CSV"** e botão **"Recalcular Totais Estaduais"** para o Admin Central.

- [x] **Etapa A.5 — Índices e validação final do Plano A**
  - **O que fazer:**
    - Criar índice composto no Firestore para `city_stats` (`stateUF ASC, total DESC`), validar `eslint firestore.rules`, publicar regras e validar `tsc --noEmit` + build.

---

## PLANO B — Governança Multi-Nível e Administração por Estado (`state_admin`)

> **Objetivo:** Permitir que o aplicativo cresça para vários estados sem sobrecarregar o Administrador Central nem exigir cadastro manual de centenas de `cityIds`, garantindo isolamento estrito por jurisdição e auditoria completa.

- [x] **PLANO B CONCLUÍDO**

### Etapas do Plano B

- [x] **Etapa B.1 — Expandir modelo de papéis e escopo estadual (`src/types/report.ts` + `src/services/adminService.ts`)**
  - **O que fazer:**
    - Evoluir `AdminRole` para `'super_admin' | 'state_admin' | 'regional_moderator'` (e preparar campo opcional `active: boolean` para suspender operador sem apagar histórico).
    - Adicionar `stateUFs: string[]` (ex.: `['SP', 'MG']`, validados contra as 27 UFs oficiais do Brasil) em `AdminOperator` e `AdminAccessInfo`.
    - Atualizar `resolveAdminAccess`, `canOperatorAccessCity` e criar `canOperatorAccessState(access, uf)`:
      - `super_admin`: acesso nacional total;
      - `state_admin`: acesso automático a qualquer cidade pertencente às UFs em `stateUFs`;
      - `regional_moderator`: acesso estrito às cidades em `cityIds`.

- [x] **Etapa B.2 — Regras de segurança RBAC em 3 níveis (`firestore.rules`)**
  - **O que fazer:**
    - Criar helpers no `firestore.rules`: `isStateAdmin()`, `isStateAdminForUF(uf)` e extração/validação de UF nas coleções administrativas.
    - Garantir que `reports`, `sponsors`, `moderation_queue`, `city_stats` e `audit_logs` carreguem `cityState` (ou validação consistente de `cityId` + `cityState`) para que `isCityAdmin(cityId, cityState)` autorize `state_admin` em O(1) sem leituras extras em cascata.
    - Ajustar permissões em `/admins/{uid}`:
      - Somente `super_admin` cria/edita/remove `super_admin` e `state_admin`;
      - `state_admin` pode listar operadores do seu estado e criar/editar/remover apenas `regional_moderator` cujas `cityIds` pertençam exclusivamente ao seu `stateUFs` (bloqueado de elevar papel ou adicionar cidade de outro estado);
      - Bloquear que qualquer operador local altere contadores globais ou apague registros de `audit_logs`.
    - Atualizar `isValidAuditLog` adicionando `stateUF` opcional e permitindo `actorRole == 'state_admin'`.

- [x] **Etapa B.3 — Fluxo de delegação de equipe por Estado e Município (`src/components/AdminDashboardModal.tsx`)**
  - **O que fazer:**
    - Na aba **Equipe & Auditoria**:
      - Permitir ao `super_admin` selecionar o papel **Admin Estadual (`state_admin`)** e escolher uma ou mais UFs em seletor visual (sem digitar slugs de cidade);
      - Permitir ao `state_admin` cadastrar **Moderadores Regionais** buscando cidades diretamente na base local do IBGE filtrada pelos seus estados autorizados (`ibgeCitiesService.ts`);
      - Exibir badge diferenciada por nível (`Super Admin Nacional`, `Admin Estadual — SP`, `Moderador Municipal`) e filtrar a timeline de `audit_logs` por UF/cidade/operador.

- [x] **Etapa B.4 — Escopo automático de moderação, anunciantes e analytics (`src/App.tsx` + `src/services/adminService.ts` + `AdminDashboardModal.tsx`)**
  - **O que fazer:**
    - Atualizar `getModerationQueue`, `queryModerationReports`, `getConsolidatedCityStats`, `getAuditLogs` e gestão de `sponsors` para suportar consultas escopadas por `cityState in access.stateUFs` quando o operador for `state_admin`.
    - No `App.tsx` e `ReportDetailModal.tsx`, calcular `canModerateCurrentCity` considerando `super_admin`, `state_admin` (se a UF da cidade atual estiver em `stateUFs`) e `regional_moderator`.

- [x] **Etapa B.5 — Índices, segurança e validação final do Plano B**
  - **O que fazer:**
    - Criar índices compostos necessários para `cityState`/`stateUF` + `updatedAt`/`createdAt` em `reports`, `sponsors`, `moderation_queue` e `audit_logs`.
    - Rodar `npx eslint firestore.rules`, publicar regras/índices na etapa de deploy e validar cenários de autorização cruzada entre estados.

---

## PLANO C — Anúncios e Impulsionamento Geográfico em Camadas

> **Objetivo:** Transformar o módulo de patrocinadores em um sistema completo de publicidade geolocalizada e escalonável em **4 camadas de alcance** (**Bairro [padrão] → Cidade → Estado → Outros Estados / Nacional**), com peso de impulsionamento, segmentação opcional por categoria e medição confiável de retorno.

- [x] **PLANO C CONCLUÍDO**

### Etapas do Plano C

- [x] **Etapa C.1 — Modelar alcance geográfico, impulsionamento e vigência (`src/types/report.ts` + `firestore.rules`)**
  - **O que fazer:**
    - Evoluir `LocalSponsor` mantendo 100% de compatibilidade com documentos legados (onde ausência de `scopeType` equivale a alcance `'city'`):
      - `scopeType`: `'neighborhood' | 'city' | 'state' | 'national'` (padrão para novos cadastros: `'neighborhood'`);
      - `targetNeighborhoods?: string[]` e `neighborhoodKeys?: string[]` (nomes normalizados sem acento/minúsculo para evitar falhas de digitação como `"Jd. Paulista"` vs `"jardim paulista"`);
      - `cityId?: string` e `cityState?: string`;
      - `targetStateUFs?: string[]` (usado nos planos `'state'` e multi-estado);
      - `boostTier`: `'local_standard' | 'city_boost' | 'state_boost' | 'national_boost'` + `priorityWeight: number`;
      - `targetCategories?: ReportCategory[]` (opcional: priorizar o anúncio em ocorrências afins, ex.: oficina em *Buraco no Asfalto*, energia solar/eletricista em *Sem Energia*);
      - `status`: `'active' | 'paused' | 'scheduled' | 'expired'`, `startsAt?: string`, `endsAt?: string`.
    - Atualizar `isValidSponsor` em `firestore.rules` e restringir quem pode publicar cada camada:
      - `regional_moderator`: apenas `'neighborhood'` e `'city'` nas suas cidades;
      - `state_admin` (quando Plano B existir): até `'state'` dentro do seu estado;
      - `super_admin`: qualquer camada, incluindo `'national'` e multi-estado.

- [x] **Etapa C.2 — Motor de consulta, ranqueamento e rodízio ponderado (`src/services/sponsorService.ts` + `src/App.tsx`)**
  - **O que fazer:**
    - Criar função `getEligibleSponsorsForCity({ cityId, cityState, userNeighborhood, activeCategory })` com 3 consultas enxutas e cacheadas em memória/TTL curto:
      1. Locais da cidade (`cityId == selectedCity.id`, preservando legados sem `status`/`scopeType`);
      2. Estaduais (`scopeType == 'state'`, `targetStateUFs array-contains selectedCity.state`, `status == 'active'`);
      3. Multi-estado / Nacionais (`scopeType == 'national'`, `status == 'active'`, `limit(10)`).
    - Criar algoritmo `rankSponsorsWithBoost(...)`:
      - Calcula relevância combinando **match de bairro** (prioridade máxima para comércio do próprio bairro), **match de categoria**, **nível de impulsionamento (`boostTier`)** e janela de vigência (`startsAt` <= agora <= `endsAt`);
      - Aplica regra de **equilíbrio de vitrine** (alternância 2 locais : 1 estadual/nacional para que anunciantes grandes não escondam totalmente o comércio local).

- [x] **Etapa C.3 — Telemetria confiável de impressões, cliques e CTR (`functions/src/index.ts` + `src/services/adminService.ts`)**
  - **O que fazer:**
    - Evoluir `trackSponsorClick` e adicionar `trackSponsorImpressions` (Cloud Function com `enforceAppCheck: true`) recebendo lote de IDs exibidos na sessão com deduplicação básica por `sessionStorage` + `IntersectionObserver` (>= 900ms) para evitar flood de gravações no Firestore; manter fallback seguro para usuários verificados.
    - Exibir automaticamente **Impressões**, **Cliques** e **CTR (%)** no painel administrativo.

- [x] **Etapa C.4 — Assistente de criação, impulsionamento e gestão de campanhas (`src/components/AdminDashboardModal.tsx`)**
  - **O que fazer:**
    - Reformular o formulário da aba **Anunciantes & Campanhas** em blocos claros:
      1. **Alcance Geográfico:** escolha visual entre **Bairro (Padrão)**, **Cidade Inteira**, **Estado (UF)** ou **Outros Estados / Nacional**;
      2. **Segmentação:** seleção de bairros da cidade, lista de UFs (para campanhas estaduais/interestaduais) e categorias de ocorrência opcionais;
      3. **Impulsionamento e Vigência:** escolha do nível (`Padrão`, `Impulsionado Cidade`, `Impulsionado Estado`, `Nacional`), datas de início/fim e pausa com 1 clique;
      4. **Métricas e Filtros:** filtro por escopo/status na lista de campanhas + cards de desempenho (Campanhas Ativas, Impressões, Cliques e CTR Médio).

- [x] **Etapa C.5 — Índices, segurança e validação final do Plano C**
  - **O que fazer:**
    - Configurar índices compostos no Firestore para `sponsors` (`cityId + createdAt`, `status + scopeType + targetStateUFs + createdAt`, `status + scopeType + createdAt` e `scopeType + createdAt`).
    - Validar regras com `npx eslint firestore.rules`, compatibilidade retroativa com anúncios legados, Functions e `npm run lint` + `npm run build`.

---

## Pendências de Deploy (Lembrete)

- [ ] **Atualizar as 11 Cloud Functions de notificação** (após finalizar as mudanças de interface):
  - Motivo: levar para a nuvem o cabeçalho `Urgency: high`, deduplicação por `notificationId` e logs detalhados de erro FCM em `dispatchNotificationToUser` (`functions/src/index.ts`).
  - Lista (`--only`): `notifyOnConfirmationMilestone`, `notifyOnCommentCreated`, `notifyOnOutageStreetJoined`, `notifyOnReportWritten`, `notifyOnModerationQueueWritten`, `notifyOnBetaFeedbackWritten`, `notifyOnAdminRequestCreated`, `notifyOnAdminRequestUpdated`, `onPetInterestCreated`, `onPetInterestUpdated`, `onPetCommentCreated`.
- [ ] **Republicar/atualizar o link público (`ais-pre`)** após concluir os ajustes visuais.

