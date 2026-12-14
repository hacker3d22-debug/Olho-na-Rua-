# Plano de Correção e Escala — Olho na Rua

> Documento vivo para acompanhamento da evolução do projeto até escala nacional (**1 milhão+ de usuários**).  
> Marque `[x]` conforme cada etapa ou fase for concluída e validada.

---

## FASE 1 — Segurança Crítica, Consultas por Cidade e Estabilidade (Imediata)
> **Objetivo:** Corrigir falhas de segurança nas regras do banco, evitar que cidades menores fiquem com o feed vazio e impedir exposição de erros técnicos.

- [x] **FASE 1 CONCLUÍDA**
  - [x] **Etapa 1.1 — Filtrar ocorrências por cidade direto no Firestore (`src/services/storageService.ts`)**
    - Trocar a query global `limit(150)` por filtro `where('cityId', '==', selectedCity.id)` + `orderBy('createdAt', 'desc')` e configurar o índice composto no Firestore. *(Fallback automático ativo caso o índice composto ainda não tenha sido criado no Console).*
  - [x] **Etapa 1.2 — Filtrar anunciantes por cidade direto no Firestore (`src/services/adminService.ts`)**
    - Consultar `sponsors` com `where('cityId', '==', selectedCity.id)` e `limit(20)` para evitar baixar anúncios de outras cidades.
  - [x] **Etapa 1.3 — Fechar brecha de resolução direta por terceiros (`firestore.rules` + `src/components/ReportDetailModal.tsx`)**
    - Bloquear na regra (`Action 3`) que terceiros marquem um problema aberto como `Resolvido` diretamente; terceiros só podem enviar para `Aguardando confirmação`, reservando a conclusão direta ao autor original ou ao Admin.
  - [x] **Etapa 1.4 — Tratar `commentsCount` e atomicidade (`firestore.rules` + `src/services/storageService.ts`)**
    - Impedir que `Action 2` altere `commentsCount` sem criação atômica real na subcoleção `comments` ou preparar migração segura do contador. *(Atomicidade bidirecional aplicada via `lastCommentId` + `existsAfter`/`getAfter`).*
  - [x] **Etapa 1.5 — Corrigir verificação de conexão e ocultar erros técnicos (`src/services/firebase.ts` + `src/App.tsx`)**
    - Remover/ajustar a leitura em `test/connection` (que gera alertas `PERMISSION_DENIED` em cada acesso), sanitizar mensagens exibidas ao usuário (sem expor JSON com `uid`/`email`) e adicionar um `ErrorBoundary` global. *(Mantido `testConnection` padrão offline-safe e adicionado `getFriendlyErrorMessage` + `ErrorBoundary` global).*
  - [x] **Etapa 1.6 — Ativar proteção anti-bot com Firebase App Check**
    - Habilitar **App Check (reCAPTCHA Enterprise)** no projeto para bloquear scripts automatizados e ataques de flood/custos no Firestore. *(Chave do projeto configurada, SDK ativo e tokens verificados no Console do Firebase).*

---

## FASE 2 — Dados Nacionais, Paginação e PWA Real (15 mil → 200 mil usuários)
> **Objetivo:** Eliminar gargalos de API externa gratuita (Nominatim), suportar todos os 5.570 municípios do Brasil e entregar experiência real de aplicativo instalável.

- [x] **FASE 2 CONCLUÍDA**
  - [x] **Etapa 2.1 — Base offline/CDN dos 5.570 municípios do IBGE (`src/services/geocodingService.ts` + `src/components/CitySelectorModal.tsx`)**
    - Substituir a busca de cidades no Nominatim por um índice local/JSON oficial do IBGE com coordenadas das sedes municipais (busca instantânea em 0ms e sem risco de bloqueio HTTP 429). *(Base compacta com 5.571 municípios em `/public/data/municipios-ibge.json`, serviço `ibgeCitiesService.ts` com pré-carregamento e busca instantânea ranqueada).*
  - [x] **Etapa 2.2 — Paginação infinita no Feed ("Carregar mais")**
    - Implementar paginação com `limit(25)` e cursor `startAfter` no Firestore para não carregar centenas de relatos de uma só vez.
  - [x] **Etapa 2.3 — Clusterização de pinos no Mapa Interativo (`src/components/MapView.tsx`)**
    - Integrar `leaflet.markercluster` para agrupar ocorrências próximas em cidades grandes e manter o mapa fluido no celular.
  - [x] **Etapa 2.4 — Proxy/Cache para Geocodificação de Endereços e GPS**
    - Criar rota backend/Cloud Function com cache para reversão de GPS e geocodificação de ruas (ou integrar provedor escalável), removendo chamadas diretas sem limite do navegador ao Nominatim público. *(Rotas `/api/geocode/reverse` e `/api/geocode/search` em `server.ts` com cache LRU+TTL, deduplicação, rate limit por IP e fila respeitando limite do Nominatim).*
  - [x] **Etapa 2.5 — PWA Completo (Instalável e Offline-friendly)**
    - Adicionar `manifest.webmanifest`, ícones oficiais (192x192 / 512x512), meta tags mobile e Service Worker para instalação na tela inicial e cache de interface. *(Configurado `vite-plugin-pwa` com `manifest.webmanifest`, ícones PNG `192x192`, `512x512`, `maskable` e `apple-touch-icon`, Workbox offline + botão de instalação in-app e indicador offline).*
  - [x] **Etapa 2.6 — Separar/desativar dados `seed` em produção**
    - Garantir que dados fictícios de exemplo (`src/data/seedData.ts`) não se misturem com ocorrências reais quando a cidade já estiver ativa em produção. *(Desativado automaticamente em builds de produção via `IS_SEED_DATA_ENABLED`, com limpeza de chaves antigas no `localStorage` e bloqueio automático por cidade em modo dev assim que existirem relatos reais no Firestore).*

---

## FASE 3 — Infraestrutura de Mídia e Escalabilidade de Banco (200 mil → 500 mil usuários)
> **Objetivo:** Retirar arquivos pesados de dentro dos documentos do Firestore e evitar limites de tamanho/concorrência.

- [x] **FASE 3 CONCLUÍDA** *(Storage ativado, regras publicadas em `gen-lang-client-0850458505` e `IS_FIREBASE_STORAGE_ENABLED` ativo no cliente)*
  - [x] **Etapa 3.1 — Migrar imagens e banners para Firebase Storage + CDN**
    - Substituir salvamento de Base64 nos documentos (`photoUrl`, `resolutionPhotoUrl`, `mediaUrl`) por upload direto no **Cloud Storage / Firebase Storage**, gravando apenas a URL otimizada no Firestore. *(Upload binário WebP/JPEG com `Cache-Control: public, max-age=31536000, immutable` no Firebase Storage, regras em `storage.rules` com suporte a Custom Claims multi-admin, fallback automático em Base64 comprimido em caso de indisponibilidade e limpeza de objetos ao excluir).*
    - [x] **Pendência manual (Console Firebase / CLI)**: Firebase Storage inicializado, `/storage.rules` publicado via CLI e upload direto em CDN ativado por padrão no cliente (`VITE_USE_FIREBASE_STORAGE !== 'false'`).
  - [x] **Etapa 3.2 — Escalar Quedas de Energia Massivas (`affectedStreets` / `affectedCoords`)**
    - Migrar a lista limitada a 40 ruas do documento pai para uma subcoleção dedicada (`/reports/{id}/affected_streets/{streetId}`) com agregação de zonas no mapa, evitando limite de array e sobrescrita simultânea. *(Subcoleção `/reports/{id}/affected_streets/{streetId}` com deduplicação por chave de rua, contador atômico `affectedStreetsCount` via `lastStreetId` no documento pai, compatibilidade retroativa com ocorrências legadas e agregação das zonas de calor no mapa e detalhes).*
  - [x] **Etapa 3.3 — Agregação de Estatísticas por Cidade (`/city_stats/{cityId}`)**
    - Salvar totalizadores pré-calculados da cidade (total de relatos, resolvidos, tempo médio, ranking de bairros) para o `StatsView` funcionar com leitura única em vez de baixar todos os relatos da cidade. *(Coleção `/city_stats/{cityId}` com leitura única em `StatsView`, sincronização transacional em criações/resoluções, recálculo automático/manual pelo Admin e fallback local caso ainda não tenha sido populada).*

---

## FASE 4 — Operação Nacional, Cloud Functions e Moderação Multi-Admin (500 mil → 1 milhão+ usuários)
> **Objetivo:** Automatizar regras críticas no servidor, barrar spam em escala e permitir equipe de moderação.

- [x] **FASE 4 CONCLUÍDA** *(Índices compostos `firestore.indexes.json`, regras e todas as 7 Cloud Functions v2 em `southamerica-east1` publicados em `gen-lang-client-0850458505`; `IS_CLOUD_FUNCTIONS_ENABLED` ativo no cliente)*
  - [x] **Etapa 4.1 — Cloud Functions para Contadores e Integridade Server-Side**
    - Mover incrementos de `confirmations`, `commentsCount`, `clicks` de anúncios e atualização de `city_stats` para triggers/endpoints no servidor. *(Implementado em `/functions/src/index.ts` com reconciliação idempotente para `confirmations`, `commentsCount`, `affectedStreetsCount`, sincronização de `/city_stats/{cityId}`, `syncAdminStorageClaims` para Storage multi-admin e função `trackSponsorClick` com App Check; índices compostos declarados em `firestore.indexes.json` para Firestore Enterprise Edition; ativo no cliente via `VITE_USE_CLOUD_FUNCTIONS !== 'false'`).*
    - [x] **Pendência manual (Console Firebase / CLI)**: Deploy concluído de `firestore:indexes`, `storage` e `functions`, com Cloud Functions ativas por padrão no cliente.
  - [x] **Etapa 4.2 — Deleção Recursiva de Subcoleções**
    - Criar trigger `onDocumentDeleted` em `/reports/{reportId}` para apagar automaticamente `comments`, `confirmations` e `resolution_confirmations` sem deixar lixo órfão no banco. *(Trigger `cleanupReportOnDelete` implementado em `/functions/src/index.ts` executando `recursiveDelete`, leitura direta de `/reports/{reportId}/confirmations` para remoção dos espelhos em `users_private/{uid}/confirmations` — compatível com Enterprise Edition sem `collectionGroup` — e limpeza das fotos vinculadas no Storage).*
    - [x] **Pendência manual (Console Firebase / CLI)**: `cleanupReportOnDelete` publicada em `southamerica-east1` junto com as demais Cloud Functions.
  - [x] **Etapa 4.3 — Rate Limiting e Botão de Denúncia ("Reportar Abuso/Spam")**
    - Limitar quantidade de publicações/comentários por usuário por hora/dia e adicionar fluxo de denúncia comunitária enviando itens suspeitos para uma fila prioritária na aba **Moderação**. *(Controle atômico no Firestore via `/users_private/{uid}/rate_limits/{bucket}` + regras de cooldown/hora/dia e feedback amigável; botão "Reportar abuso/spam" com motivo único por usuário em `/reports/{id}/abuse_reports/{uid}` alimentando `/moderation_queue/{id}` na aba **Moderação**).*
  - [x] **Etapa 4.4 — RBAC Multi-Operador e Auditoria no Painel Admin**
    - Substituir o admin único hardcoded por coleção `/admins/{uid}` (ou Custom Claims) com papéis (Super Admin, Moderador Regional) e registro de histórico de ações (`audit_logs`). *(Papéis `super_admin` e `regional_moderator` em `/admins/{uid}` com regras escopadas por cidade em `firestore.rules`, auto-registro resiliente do Super Admin fundador, gestão de equipe e trilha imutável `/audit_logs/{logId}` na nova aba **Equipe & Auditoria**).*
  - [x] **Etapa 4.5 — Melhoria na Visão de Analytics e Paginação na Moderação**
    - Adicionar busca, filtros por cidade/status/categoria e paginação na aba **Moderação** e métricas globais consolidadas de todas as cidades no Painel Admin. *(Visão Consolidada na aba **Analytics & Bairros** lendo `/city_stats` com ranking por município e distribuição por categoria; aba **Moderação** com busca textual com debounce, filtros de município/status/categoria e paginação por cursor `startAfter` no Firestore com fallback automático).*

---

## LEMBRETE FINAL — Comandos, Console e Publicação (Executar após concluir todas as implementações)
> **Nota:** Deixar para rodar tudo de uma vez ao final do ciclo de implementações antes de liberar para os usuários.

- [ ] **1. Publicar novas Cloud Functions (`trackSponsorImpressions`, `trackSponsorClick`, `cleanupSponsorOnDelete`, `syncSponsorSchedules`, `enforceReportRetentionPolicy`, `rebuildCityStats`, `notifyOnConfirmationMilestone`, `notifyOnCommentCreated`, `notifyOnOutageStreetJoined`, `notifyOnReportWritten`, `notifyOnModerationQueueWritten`, `notifyOnBetaFeedbackWritten`)**
  - Rodar no terminal (Windows PowerShell/CMD):
    ```powershell
    firebase.cmd deploy --only functions --project gen-lang-client-0850458505
    ```
  - *(Inclui encerramento/ativação automática de anúncios agendados e disparos automáticos server-side de notificações in-app e Web Push para apoios, comentários, novas ruas de queda de energia, problemas no bairro, resoluções, moderação e feedbacks).*
- [ ] **2. Conferir Regras de Segurança (Firestore + Storage) e Índices**
  - Publicar os novos índices compostos do Firestore (inclui `notifications` por `uid + createdAt`, `users_private` por `homeCityId + neighborhoodKey`, `comments.authorId` `COLLECTION_GROUP`, e índices de relatórios e anunciantes), além das regras do Firestore e Storage (`avatars/`):
    ```powershell
    firebase.cmd deploy --only firestore:indexes,firestore:rules,storage --project gen-lang-client-0850458505
    ```
  - Validar `npx eslint firestore.rules` antes do deploy final.
- [ ] **3. Conferir Firebase Auth, App Check e Cloud Messaging (V1) no Console**
  - **Authentication → Settings → Authorized domains**: garantir presença dos domínios `ais-dev-3pfg2sxqd5fynitj4lfafc-235777473457.us-west2.run.app`, `ais-pre-3pfg2sxqd5fynitj4lfafc-235777473457.us-west2.run.app` e domínio customizado final (se houver).
  - **Google Cloud reCAPTCHA Enterprise / Firebase App Check**: confirmar que os domínios acima estão permitidos na chave pública para não bloquear login ou envio de ocorrências/feedbacks.
  - **Cloud Messaging → Firebase Cloud Messaging API (V1)**: confirmar status **Ativada** no Console (chave pública `vapidKey` já configurada em `firebase-applet-config.json`).
- [ ] **4. Republicar o App no AI Studio**
  - Republicar para atualizar a versão compartilhada (`ais-pre-*`) com todas as implementações concluídas (incluindo Triagem Objetiva de Urgência, Testes de Lançamento/Feedback e próximas entregas) e realizar um teste completo ponta a ponta em celular/desktop.

