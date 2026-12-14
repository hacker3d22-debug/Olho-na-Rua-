# Plano de Implantações Futuras — Olho na Rua

> Documento vivo de planejamento modular para futuras melhorias do **Olho na Rua**.  
> Novas ideias e prioridades serão adicionadas aqui em sequência (**Fase 1**, **Fase 2**, **Fase 3**...), marcando `[x]` conforme cada etapa for implementada e validada.

---

## Visão Geral das Fases

| Fase | Título | Status | Dependência de Backend / Firebase | Impacto Principal |
| :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | Grade Compacta em 2 Colunas no Celular (Modo Vitrine + Detalhe ao Clicar) | `[ ] Planejada` | **Nenhuma** (100% frontend) | `FeedView.tsx`, `PetsView.tsx`, `ReportCard.tsx`, `PetPostCard.tsx`, `App.tsx` |

---

## FASE 1 — Grade Compacta em Múltiplas Colunas no Celular (Modo Vitrine)

> **Objetivo:** Reduzir a rolagem excessiva no celular em cidades com muitas ocorrências ou publicações de pets, exibindo **2 cards lado a lado no celular** (mantendo **2 em telas médias e 3 no computador**) em formato enxuto, abrindo a visualização completa ao clicar no card.
>
> **Momento ideal de ativação:** Quando as cidades já tiverem maior volume de publicações (ex.: 15 a 20+ registros ativos). Em cidades com poucos posts, o card completo em 1 coluna continua sendo melhor para valorizar o conteúdo e evitar sensação de feed vazio.

- [ ] **FASE 1 CONCLUÍDA**

### Etapas da Fase 1

- [ ] **Etapa 1.1 — Regra de ativação e alternância de visualização**
  - **Arquivos:** `src/components/FeedView.tsx`, `src/components/PetsView.tsx`, `src/App.tsx`.
  - **O que fazer:**
    - Definir a estratégia de exibição no celular:
      - **Modo inteligente por volume** (ex.: usar 1 coluna enquanto a cidade tiver poucos registros e ativar 2 colunas automaticamente ao atingir um mínimo como `12`–`15` publicações), **e/ou**
      - **Seletor discreto de visualização** (ex.: alternar entre *Completa* e *Compacta* com preferência salva em `localStorage`).
    - Garantir que o modo padrão respeite cidades iniciantes sem prejudicar a descoberta.

- [ ] **Etapa 1.2 — Variante compacta dos cards (`ReportCard` e `PetPostCard`)**
  - **Arquivos:** `src/components/ReportCard.tsx`, `src/components/PetPostCard.tsx`.
  - **O que fazer:**
    - Adicionar propriedade opcional `variant?: 'full' | 'compact'` nos componentes de card.
    - No modo `compact` (para 2 colunas no celular):
      - Exibir apenas o essencial para escolha rápida: foto (`aspect-[4/3]` ou `aspect-square`), título em até 2 linhas, categoria/tipo, bairro, status e contador de confirmações/apoios.
      - Ocultar elementos que alongam demais o card na vitrine (cabeçalho com avatar/nome do autor, descrição longa e textos secundários), deixando todos os detalhes completos para quando o usuário clicar e abrir o modal (`ReportDetailModal` / `PetDetailModal`).
    - Manter o card inteiro clicável para abrir a publicação em tela maior.

- [ ] **Etapa 1.3 — Ajuste do grid responsivo e banners de patrocinadores**
  - **Arquivos:** `src/components/FeedView.tsx`, `src/components/PetsView.tsx`, `src/components/SponsorCarousel.tsx`.
  - **O que fazer:**
    - Ajustar o grid no modo compacto para `grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4` (2 colunas no celular/tablet e 3 no desktop).
    - Configurar os blocos especiais (patrocinadores intercalados no feed, destaques oficiais e estados vazios/descoberta) com `col-span-full` para ocuparem a largura total sem quebrar o alinhamento das 2 colunas.

- [ ] **Etapa 1.4 — Validação visual em telas estreitas e toque**
  - **Arquivos:** `src/components/ReportCard.tsx`, `src/components/PetPostCard.tsx`.
  - **O que fazer:**
    - Testar em larguras típicas de celular (`360px` a `390px`) para evitar quebra feia de títulos, sobreposição de badges ou botões apertados.
    - Garantir áreas de toque confortáveis (`min-h-[44px]`) e abertura fluida do modal de detalhes ao tocar em qualquer publicação.
    - Validar `tsc --noEmit` e build final (`npm run build`).

---

## Próximas Fases (Espaço Reservado)

> Conforme novas necessidades surgirem no crescimento do **Olho na Rua**, adicionaremos abaixo como **Fase 2**, **Fase 3**, etc., seguindo a mesma estrutura em etapas.
