# Plano de Implantação — Mapa Inteligente por Segmentos de Rua e Calor (`Olho na Rua 2.0`)

> Plano técnico incremental em **4 etapas** para evoluir o mapeamento atual (`MapView.tsx` + `affected_streets`) para um sistema preciso de segmentos de ruas persistidos no Firestore, protegido contra duplicidade por usuário (`uid`) e com mapa de calor por intensidade.
>
> Cada etapa entrega valor funcionando em produção sem quebrar o que já está no ar. Marque `[x]` conforme cada item for implementado e validado.

---

## Visão Geral das Etapas

| Etapa | Objetivo Principal | Depende de Deploy em | Impacto Principal |
| :--- | :--- | :--- | :--- |
| **Etapa 1** | Corrigir geometria das ruas em produção via Cloud Function (Overpass) | **Cloud Functions** + **Hosting** | `functions/src/index.ts`, `src/services/geocodingService.ts` |
| **Etapa 2** | Persistir polilinhas (`LineString`) no Firestore + cache compartilhado | **Cloud Functions** + **Firestore Rules** + **Hosting** | `src/types/report.ts`, `firestore.rules`, `firebase-blueprint.json`, `functions/src/index.ts`, `storageService.ts`, `MapView.tsx` |
| **Etapa 3** | Travar participação única por `uid` em cada rua/segmento | **Firestore Rules** + **Cloud Functions** + **Hosting** | `firestore.rules`, `firebase-blueprint.json`, `src/services/storageService.ts`, `ReportDetailModal.tsx`, `CreateReportModal.tsx` |
| **Etapa 4** | Mapa de calor por intensidade, legenda, filtros e categorias lineares | **Hosting** (e Rules/Functions se ampliar categorias) | `src/constants/categories.ts`, `src/components/MapView.tsx`, `src/services/storageService.ts` |

---

## ETAPA 1 — Corrigir Geometria das Ruas em Produção (Cloud Function)

> **Problema atual:** `/api/geocode/street-geometry` existe apenas no `server.ts` local e retorna HTML `index.html` no Firebase Hosting (`olhonarua.app.br`), fazendo `fetchStreetGeometry()` retornar `[]` e o mapa cair sempre no círculo ou linha reta.
>
> **Objetivo:** Colocar a consulta de geometria da Overpass API rodando no Firebase Cloud Functions (`southamerica-east1`) para que o traçado real das ruas funcione em produção.

- [ ] **ETAPA 1 CONCLUÍDA**

### Passos da Etapa 1

- [x] **1.1 — Criar Cloud Function de consulta de geometria (`functions/src/index.ts`)**
  - Portar a lógica já validada de `fetchStreetGeometryOverpass`, `normalizeStreetForMatch`, `stripStreetPrefix` e `decimatePolyline` (de `server.ts`) para uma Cloud Function (`getStreetGeometry`, via `onCall` com suporte opcional a App Check).
  - Retornar os segmentos simplificados (`Array<Array<[number, number]>>` serializados de forma compatível com JSON/Callable) e os `osmWayIds` encontrados.
  - Garantir timeout curto e fallback entre espelhos da Overpass API (`overpass-api.de` e `overpass.kumi.systems`), retornando `[]` sem quebrar em caso de indisponibilidade externa.

- [x] **1.2 — Conectar `fetchStreetGeometry` à Cloud Function (`src/services/geocodingService.ts`)**
  - Atualizar `fetchStreetGeometry(lat, lng, address)` para chamar a Cloud Function `getStreetGeometry` em produção (mantendo cache em memória na sessão e fallback gracioso se offline).
  - Preservar compatibilidade local caso `/api/geocode/street-geometry` esteja rodando no `server.ts` em desenvolvimento.

- [ ] **1.3 — Validar desenho real das ruas em produção (`olhonarua.app.br`)**
  - Testar `tsc --noEmit`, build de `functions/` e deploy de `functions` + `hosting`.
  - Confirmar no mapa de produção (`MapView.tsx`) que ocorrências ativas de **Sem Água** e **Sem Energia** já desenham o traçado real da rua com `drawStreetCorridor` em vez de círculos.

---

## ETAPA 2 — Persistir Geometrias no Firestore + Identidade Composta da Rua

> **Problema atual:** Mesmo com Cloud Function, consultar a Overpass toda vez que usuários abrem o `MapView` gera lentidão, limite de 12 alvos por vez (`targets.slice(0, 12)`) e risco de bloqueio na Overpass. Além disso, `normalizeStreetKey(address)` hoje colide se houver duas ruas com o mesmo nome em bairros diferentes da mesma cidade.
>
> **Objetivo:** Salvar a geometria simplificada da via no Firestore **uma única vez** na criação/adesão da rua e reutilizá-la para todos os visitantes do mapa.

- [ ] **ETAPA 2 CONCLUÍDA**

### Passos da Etapa 2

- [x] **2.1 — Evoluir tipos de segmento e cache geográfico (`src/types/report.ts`)**
  - Estender `AffectedStreetEntry` com campos opcionais persistidos:
    - `neighborhoodKey?: string` (para diferenciar ruas homônimas em bairros distintos);
    - `osmWayIds?: number[]` e `osmResolvedAt?: string`;
    - `geometrySegments?: Array<{ points: string[] }>` (polilinhas simplificadas da via no formato compacto `"lat,lng"`, separadas de `points` que guarda os pontos pontuais dos moradores).
  - Definir estrutura da coleção de cache geográfico compartilhado `osm_street_cache/{cacheKey}` (`cityId`, `neighborhoodKey`, `streetKey`, `osmWayIds`, `segments`, `resolvedAt`, `expiresAt`) para reaproveitar geometrias entre ocorrências futuras da mesma rua.

- [x] **2.2 — Atualizar regras e blueprint (`firestore.rules` e `firebase-blueprint.json`)**
  - Atualizar `isValidAffectedStreet` em `firestore.rules` para aceitar os novos campos opcionais de geometria/metadados com limites seguros de tamanho (sem permitir que clientes comuns falsifiquem geometrias arbitrariamente; escrita da geometria feita via Cloud Function/Admin SDK ou validação estrita).
  - Configurar `osm_street_cache/{cacheKey}` como leitura pública (`allow get`) e escrita bloqueada ao cliente (`allow write: if false`, escrita exclusiva via Cloud Function).

- [x] **2.3 — Resolver e gravar geometria automaticamente no backend (`functions/src/index.ts`)**
  - Criar/expandir trigger em `reports/{reportId}/affected_streets/{streetId}` (`onDocumentCreated` / enriquecimento na criação) para:
    1. Verificar primeiro `osm_street_cache/{cacheKey}` no Firestore;
    2. Em cache miss, consultar a Overpass API, simplificar os segmentos (`decimatePolyline`, ~15–25 pontos por segmento) e gravar em `osm_street_cache`;
    3. Gravar `osmWayIds`, `osmResolvedAt` e `geometrySegments` diretamente no documento de `affected_streets/{streetId}`.
  - *(Importante: quando a Cloud Function atualizar `affected_streets`, evitar loops infinitos de trigger verificando `osmResolvedAt`.)*

- [x] **2.4 — Corrigir chave de rua por bairro (`src/services/storageService.ts` + `firestore.rules`)**
  - Incluir contexto do bairro (`neighborhoodKey`) ou sufixo geográfico seguro na chave de `affected_streets` quando houver risco de rua homônima em bairros diferentes da mesma cidade, evitando misturar confirmações de bairros distantes.

- [x] **2.5 — Ler geometria persistida diretamente no mapa (`src/components/MapView.tsx` e `storageService.ts`)**
  - Atualizar `subscribeToAffectedStreets` / `fetchAffectedStreetsForReport` para hidratar `geometrySegments` e `osmWayIds`.
  - No `MapView.tsx`, usar `street.geometrySegments` diretamente quando disponível (zero chamadas à Overpass/Cloud Function ao abrir o mapa), mantendo `fetchStreetGeometry` apenas como fallback para registros antigos ainda sem geometria salva.

---

## ETAPA 3 — Controle Rigoroso de Participação por UID (Anti-Inflação)

> **Problema atual:** Embora o relato pai impeça votos repetidos via `reports/{reportId}/confirmations/{uid}`, a subcoleção `reports/{reportId}/affected_streets/{streetId}` não registra participantes por `uid`. Um mesmo usuário pode chamar `joinPowerOutage` repetidas vezes para a mesma rua e inflar `reportsCount`.
>
> **Objetivo:** Garantir atomicamente no banco e nas regras de segurança que cada usuário conte no máximo **1 vez por rua afetada**, sem expor `uid`s nas leituras públicas do mapa.

- [ ] **ETAPA 3 CONCLUÍDA**

### Passos da Etapa 3

- [x] **3.1 — Criar subcoleção de participantes por rua (`firestore.rules` + `firebase-blueprint.json`)**
  - Definir `reports/{reportId}/street_participants/{participantId}` (onde `participantId = "${streetId}__${uid}"`), armazenando `reportId`, `streetKey`, `uid`, `coverageScope` e `createdAt`.
  - Restringir leitura pública (`allow list: if false`; `allow get` apenas para o próprio `uid` ou operadores/admins) para preservar privacidade e evitar leituras extras ao abrir o mapa.

- [x] **3.2 — Endurecer regras atômicas de incremento em `affected_streets` (`firestore.rules`)**
  - Em `reports/{reportId}/affected_streets/{streetId}`:
    - No `allow create`: exigir criação simultânea de `street_participants/${streetId}__${request.auth.uid}` (`!exists(...) && existsAfter(...)`) com `reportsCount == 1`.
    - No `allow update`: permitir `reportsCount == existing().reportsCount + 1` **somente** quando `street_participants/${streetId}__${request.auth.uid}` não existia antes da transação e passa a existir na mesma transação (`!exists(...) && existsAfter(...)`).
    - Caso o usuário já exista em `street_participants` e esteja apenas refinando `coverageScope` (ex.: de parcial para rua inteira), permitir atualização sem incrementar `reportsCount`.

- [x] **3.3 — Atualizar transações no cliente (`src/services/storageService.ts`)**
  - Em `createReport`: gravar no mesmo `writeBatch` o documento inicial em `street_participants/{streetId}__{uid}` para a rua de origem.
  - Em `joinPowerOutage`: dentro de `runTransaction`, ler `street_participants/{streetId}__{uid}`:
    - Se já existir: **não** incrementar `reportsCount` (apenas promover `coverageScope` se maior, sem inflar a contagem);
    - Se não existir: criar o participante e incrementar `reportsCount + 1`.

- [x] **3.4 — Feedback claro na interface (`ReportDetailModal.tsx` e `CreateReportModal.tsx`)**
  - Informar claramente quando o morador já confirmou aquela rua específica (ex.: *"Você já confirmou esta rua"*), mantendo a opção de atualizar apenas a abrangência se o problema piorar para a rua inteira.

---

## ETAPA 4 — Mapa de Calor por Segmentos, Intensidade, Filtros e Legenda

> **Objetivo:** Transformar o traçado único por categoria em um mapa de calor visualmente claro, baseado em moradores independentes e recentes, expandindo somente pelas ruas onde há confirmação real.

- [ ] **ETAPA 4 CONCLUÍDA**

### Passos da Etapa 4

- [x] **4.1 — Definir modelo de intensidade e paletas por categoria (`src/constants/categories.ts`)**
  - Calcular nível de intensidade (`low` / `medium` / `high` / `critical`) com base no número de moradores independentes (`reportsCount`) e recência da última confirmação.
  - Definir escalas visuais sem misturar categorias no mesmo mapa:
    - **Sem Água:** azul claro → azul intenso → índigo/roxo crítico;
    - **Sem Energia / Alagamento:** amarelo → laranja → vermelho crítico.

- [x] **4.2 — Evoluir `drawStreetCorridor` e `renderStreetOverlay` (`src/components/MapView.tsx`)**
  - Aplicar cor, largura do halo e opacidade progressivas de acordo com a intensidade calculada de cada segmento de `affected_streets`.
  - Garantir a regra de ouro: **expansão estrita por evidência** (uma rua adjacente só é pintada quando recebe confirmação real nela, nunca por raio de proximidade).
  - Otimizar camada Leaflet para múltiplos segmentos (evitar sobreposição feia em cruzamentos usando `pane` dedicado para calor abaixo dos pinos/clusters).

- [x] **4.3 — Avaliar e habilitar categorias lineares extras (ex.: `Alagamento`)**
  - Estender opcionalmente o fluxo de segmentos de rua para `'Alagamento'` (e eventualmente `'Iluminação Pública'` em trechos de rua inteira), mantendo categorias pontuais (`'Buraco no Asfalto'`, `'Lixo/Entulho'`, `'Árvore Caída'`, `'Alerta de Segurança'`) exclusivamente com marcadores individuais.

- [x] **4.4 — Legenda e controles no mapa (`src/components/MapView.tsx`)**
  - Adicionar legenda compacta e discreta no mapa explicando os níveis de intensidade (poucas confirmações → concentração crescente → área crítica) e respeitando os filtros de categoria e *"Mostrar resolvidos"*.
  - Manter carregamento rápido e boa legibilidade em telas estreitas de celular (`360px+`).

- [ ] **4.5 — Auditoria final de segurança, cota e deploy coordenado**
  - Validar `eslint` em `firestore.rules`, `tsc --noEmit`, `npm run build` na raiz e em `functions/`.
  - Publicar na ordem segura: `firestore:rules` + `firestore:indexes` → `functions` → `hosting` (`olhonarua.app.br`).
