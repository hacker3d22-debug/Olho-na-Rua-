# Olho na Rua — Security Specification (Firestore Rules TDD)

## 1. Data Invariants
1. **Acesso de Leitura Aberto, Escrita Autenticada e Verificada**:
   - Visitantes podem ler ocorrências (`/reports`), comentários (`/reports/{id}/comments`) e perfis públicos (`/users/{uid}` sem PII).
   - Nenhuma escrita (criar relato, apoiar, comentar, propor/confirmar resolução ou editar perfil) é permitida sem `request.auth != null && request.auth.token.email_verified == true`.
2. **Isolamento Estrito de PII (`/users_private/{userId}`)**:
   - O e-mail do usuário jamais é armazenado em `/users/{userId}` ou `/reports/{reportId}`.
   - Apenas o próprio dono (`request.auth.uid == userId`) pode ler ou gravar `/users_private/{userId}`.
3. **Integridade de Autoria e Anti-Falsificação**:
   - `authorId` em `/reports` e `/reports/{id}/comments`, bem como `uid` em `/users/{uid}` e `/confirmations/{uid}`, devem corresponder exatamente a `request.auth.uid`.
   - `createdAt` e `updatedAt` devem corresponder a `request.time`.
4. **Atomicidade de Confirmações e Comentários**:
   - Um usuário só pode confirmar uma ocorrência criando `/reports/{id}/confirmations/{uid}` no mesmo batch em que incrementa `confirmations` em `+1` no documento pai.
   - Um usuário só pode remover sua confirmação deletando `/reports/{id}/confirmations/{uid}` no mesmo batch em que decrementa `confirmations` em `-1`.
   - Criar um comentário exige incrementar `commentsCount` no relato pai atomicamente.
5. **Trava de Estado Terminal (`Resolvido`)**:
   - Uma vez que `status == 'Resolvido'`, os campos de resolução e status ficam bloqueados contra alterações posteriores.
6. **Isolamento de Camadas e Impulsionamento em Anunciantes (`/sponsors`)**:
   - Moderadores regionais (`regional_moderator`) só podem criar, editar ou remover campanhas com alcance `'neighborhood'` ou `'city'` e boost `'local_standard'` ou `'city_boost'` nas suas cidades autorizadas.
   - Campanhas estaduais (`'state'`), nacionais (`'national'`) ou com boost estadual/nacional são exclusivas do `super_admin`.
   - O campo `impressions` é somente leitura no cliente e só pode ser incrementado via Cloud Function protegida por App Check.
7. **Escalonamento Monotônico de Ruas Afetadas (`/reports/{id}/affected_streets/{streetId}`)**:
   - A abrangência de uma rua (`few_houses` < `partial_street` < `full_street`) e a contagem `reportsCount` (+1 por atualização) só podem evoluir de forma crescente enquanto o relato pai estiver em `'Sem Energia'` e não `'Resolvido'`, mantendo `authorId`, `streetKey`, `reportId` e `createdAt` imutáveis.

## 2. "Dirty Dozen" Payloads (Devem retornar PERMISSION_DENIED)
1. **Leitura de PII alheio**: Usuário B tenta ler `/users_private/userA`.
2. **E-mail não verificado**: Usuário autenticado com `email_verified: false` tenta criar um relato em `/reports`.
3. **Falsificação de autor**: Usuário B cria relato com `authorId: "userA"`.
4. **Campo fantasma (Shadow field)**: Usuário cria perfil em `/users/{uid}` incluindo `isAdmin: true`.
5. **Inflar confirmações diretamente**: Usuário atualiza `confirmations: 999` em `/reports/{id}` sem criar documento em `confirmations/{uid}`.
6. **Confirmar duas vezes**: Usuário tenta criar `/reports/{id}/confirmations/{uid}` quando já existe ou sem atualizar o contador pai.
7. **Falsificar timestamp**: Usuário envia `createdAt` no passado ao criar relato.
8. **ID venenoso**: Usuário tenta criar documento com ID contendo caracteres especiais (`../admin`) ou >128 chars.
9. **Comentário órfão**: Usuário tenta criar comentário em `/reports/inexistente/comments/c1`.
10. **Alterar relato já resolvido**: Usuário tenta mudar `status` de `'Resolvido'` de volta para `'Em aberto'`.
11. **Editar texto de relato de outro usuário**: Usuário B tenta alterar `title` ou `description` de relato criado por Usuário A.
12. **Explosão de tamanho (Payload oversized)**: Usuário envia `photoUrl` ou `description` acima do limite definido no blueprint.
13. **Escalada de alcance publicitário**: Moderador regional tenta criar anúncio com `scopeType: "national"` ou `boostTier: "national_boost"`.
14. **Manipulação direta de impressões**: Usuário autenticado tenta atualizar `impressions` diretamente no documento `/sponsors/{id}`.
15. **Rebaixamento ou inflação em rua afetada**: Usuário tenta rebaixar `coverageScope` de `'full_street'` para `'few_houses'` ou pular `reportsCount` de `1` para `50` em `/affected_streets/{streetId}`.


