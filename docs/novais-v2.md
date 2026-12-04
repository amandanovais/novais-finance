# Revisão do NovAI$ 2.0

## Arquitetura e auditoria

A revisão partiu de `55e3df7`. O repositório continha `index.html` e `README.md`. A aplicação estática carrega o SDK Firebase compatível 9.23.0 e Chart.js 4.4.0. Usa **Realtime Database** e autenticação do Google, com o estado financeiro no caminho `users/{uid}`. Os arquivos relativos continuam funcionando no subdiretório do GitHub Pages. Nenhuma configuração de deploy foi adicionada.

O estado legado é mantido em reais. A camada de cálculo converte na entrada e soma inteiros em centavos. O caminho do usuário, UIDs, objetos existentes e campos desconhecidos são preservados. O objeto aditivo `v2` tem versão 1. A leitura de dados antigos preserva os registros brutos e dispensa migração destrutiva. A transação de escrita compara o último snapshot recebido antes de enviar alterações e recusa uma versão concorrente. O aplicativo mostra o estado atualizado quando detecta conflito. Uma aba com a versão anterior pode regravar o nó inteiro, por isso, durante a adoção, todos os dispositivos devem atualizar a página antes de editar.

| Sintoma | Causa observada e correção |
| --- | --- |
| Negativos sem sinal | O formatador usava valor absoluto. A moeda assinada agora usa o formatador de BRL com centavos. |
| Saldos divergentes e projeção vazia | As telas usavam filtros diferentes para datas e confirmações. A projeção central separa histórico, saldo atual e eventos futuros, incluindo faturas, acordos e compromissos vencidos. |
| Sugestões de consumo no déficit | A regra anterior subtraía alguns compromissos e dividia o saldo pelos dias restantes. O limite usa o menor saldo projetado em 12 meses menos margem configurável, com mínimo de zero. Uma diferença de conciliação em aberto também zera a margem disponível. |
| Sugestões de aporte incompatíveis | O cálculo anterior ignorava despesas previstas. A versão atual suspende sugestões com déficit projetado, resultado mensal não positivo, pendência de conciliação ou modo recuperação ativo. |
| Saúde contraditória | O score misturava disponibilidade de caixa, reservas e patrimônio. O painel exibe valores que explicam o risco, o primeiro déficit, a necessidade de caixa e a recuperação. |
| Contagem imprecisa de dias sem gastos | A regra antiga contava apenas três categorias e podia presumir histórico sem lançamentos. A regra considera consumo real e compras de cartão a partir do período observado. |
| Cobrança duplicada | A confirmação da fatura agora veta repetição, a divisão das parcelas preserva o total em centavos e o alerta de duplicidade distingue centavos e exclui movimentações internas. A importação recusa IDs e lançamentos repetidos. Duplicidades históricas são sinalizadas para revisão e preservadas. |
| Saldo inicial e rendas internas | Saldo inicial fica na abertura. Resgates, aportes e transferências entram no caixa da conta e saem do cálculo consolidado de renda/consumo. Estornos explícitos reduzem a despesa. |
| Acordos retidos na folha | Acordos marcados como já retidos no salário líquido continuam registrados, com parcelas e término, e ficam fora da projeção de saída bancária. Registros legados são preservados até classificação pelo titular. |
| Gastos no cartão | Uma compra afeta o envelope pelo total na data da compra. Parcelas entram no caixa conforme o vencimento da fatura, e a baixa substitui a obrigação virtual pela saída realizada. A fatura fica fora dos envelopes de consumo. |
| Realizado e previsto | Lançamento futuro ou explicitamente planejado fica fora do saldo atual. Previsões vencidas de saída entram no primeiro dia do cenário e mantêm a data de origem. Receitas vencidas que seguem pendentes precisam de nova data ou confirmação. |

### Horizontes de caixa na tela inicial

Todos os recortes partem do mesmo saldo bancário e da mesma sequência de lançamentos. Cada saldo projetado é o saldo anterior mais o valor da movimentação. Em uma mesma data, as entradas previstas precedem as saídas. Saídas vencidas ainda em aberto entram no dia de hoje. Receitas vencidas pendentes precisam de nova data ou confirmação.

| Métrica | Período e cálculo |
| --- | --- |
| Falta em caixa no período | De hoje à data do primeiro recebimento externo previsto, incluindo o dia. Quando falta uma previsão de recebimento, o limite é o fim do mês. O valor é zero ou o oposto do menor saldo, se negativo. |
| Saldo final projetado do mês | Saldo após a última movimentação até o fim do mês atual. O painel também mostra o menor saldo deste mês e sua data. |
| Menor saldo e falta no pior déficit | De hoje ao último dia do 12º mês de calendário, incluindo o atual. A falta para evitar o pior déficit é o oposto do menor saldo quando ele fica negativo. O painel mostra a data do pior ponto e a do primeiro déficit. |

As projeções incluem entradas previstas e estimadas, despesas cadastradas, faturas, acordos e compromissos de viagem. Uma saída já vinculada por cartão, mês da fatura e titular reduz só a parte virtual correspondente, inclusive quando a marca antiga de baixa estiver ausente. Lançamentos avulsos sem vínculo não são deduplicados por descrição ou valor, pois podem representar despesas diferentes.

### Resumo mensal do Extrato

O topo usa o mesmo fluxo de caixa que o saldo no fim de cada dia. Meses futuros mostram entradas e saídas previstas, incluindo salários e compromissos agendados. No mês atual, o resumo inclui os lançamentos realizados e informa a parte prevista. Meses encerrados mostram os movimentos realizados. O saldo de fechamento incorpora o que vinha do mês anterior. Filtros de lista e busca deixam esse balanço intacto.

No Extrato, a **Verba semanal prevista** aparece em uma linha roxa de gasto possível e fica fora do total de saídas e da contagem de movimentações. O resumo dos meses atual e futuros compara os saldos **Se usar a verba** e **Se segurar a verba** sempre que a verba estiver ativa. A lista diária e o calendário mostram a comparação quando os saldos diferem. **Ver previsão na lista** abre as linhas roxas mesmo quando um filtro as escondeu. Se a verba estiver desativada, o Extrato mostra um atalho para configurá-la. O cenário de segurar a verba retira só a parte ainda sem gasto registrado até aquela data. Ambos os saldos incluem despesas reais, compras já previstas e contas. O plano da reserva usa o cenário que inclui o gasto da verba.

### Recebimentos mensais

No Extrato, salve uma entrada como **Mensal** para gerar os recebimentos previstos. O dia 15 é mantido e o dia 31 vai para o último dia nos meses mais curtos. A antecipação para sexta-feira em fim de semana é opcional. Para completar um grupo existente, edite a entrada e marque **Gerar as próximas ocorrências que faltam**. Ocorrências existentes e exclusões ainda registradas na lixeira são preservadas.

Entradas antigas com o rótulo Mensal, mas sem série, são incluídas como estimativas no Extrato e no fluxo de caixa até você salvar a série. O plano da reserva usa esse mesmo fluxo. Recebimentos previstos não alteram o saldo realizado antes de serem confirmados.

### Plano da reserva

Abra **Mais → Investimentos → Abrir plano da reserva**. Marque os investimentos elegíveis no campo “Faz parte da reserva de emergência”. A previsão usa o fluxo da sua conta até o fim da projeção de 12 meses, sugere saques para cobrir o negativo e indica qualquer falta que exceda a reserva disponível acima do piso. As devoluções sugeridas preservam a margem de segurança e consideram as contas dos dias seguintes. O plano assume que os ativos marcados podem ser resgatados a tempo.

O valor real em aberto é calculado pelos resgates realizados da reserva menos as devoluções registradas, em ordem cronológica. Aportes comuns não abatem esse valor. Para um aporte que já conste do extrato, use **Histórico da reserva → Marcar como devolução**. Isso só classifica o aporte existente. Registrar uma movimentação realizada pelo plano exige confirmação e atualiza o extrato e o investimento em conjunto.

Para corrigir um valor, toque no saque ou na devolução no **Extrato → Editar movimentação**. O mesmo botão fica em **Plano da reserva → Histórico da reserva**. Depois de revisar e confirmar, a edição atualiza o lançamento e o investimento em conjunto e recalcula o que falta devolver. Quando o app consegue identificar com segurança o par de uma movimentação antiga, a revisão também inclui o vínculo.

Para registrar dinheiro que rendeu e ficou aplicado, use **Investimentos → Movimentar → Rendimento**. O rendimento aumenta o saldo do investimento. O saldo bancário e o valor a devolver à reserva ficam iguais. Se você registrou um rendimento como aporte ou devolução, marque **Foi rendimento e ficou aplicado** no editor e confirme a correção. Para cancelar um lançamento inteiro feito por engano, use **Excluir movimentação** no editor. A revisão mostra o efeito no investimento e, quando houver vínculo, no Extrato. O histórico de alterações permite desfazer a correção ou exclusão.

O **Saque único da reserva** estima o valor do pior déficit até o fim dos 12 meses, com o prazo no primeiro dia negativo. Se o saldo acima da reserva protegida for insuficiente, separa o valor possível da diferença em aberto. Nesse cenário, as devoluções só começam a partir do mês seguinte ao último saque e preservam o caixa dos meses futuros e a margem configurada. A alternativa de saques conforme a necessidade continua na mesma tela.

Em **Simular desconto de adiantamento salarial**, informe a parcela do salário já recebida que ainda será descontada e escolha o recebimento futuro. Use o campo quando esse recebimento ainda está registrado pelo valor cheio. O desconto vale apenas para a simulação do saque único. Suas transações e seu saldo registrado permanecem os mesmos.

### Verba semanal e viagens

Em **Início → Definir verba semanal** ou **Plano da reserva → Verba semanal para o dia a dia**, salve quanto precisa para viver por semana. A projeção separa o saldo dessa verba na segunda-feira, ou hoje para a semana atual. Gastos de alimentação, restaurante, delivery, transporte, lazer e compras pessoais reduzem a provisão. As contas fixas, despesas parceladas lançadas no Extrato, assinaturas do cartão e gastos vinculados a uma viagem têm previsão própria.

Ao registrar uma despesa ou compra no cartão, o app mostra quanto já foi gasto, quanto já está previsto e quanto resta na semana da data escolhida. Ao digitar o valor, ele indica o que sobraria ou quanto ficaria acima da verba. Compras no cartão comprometem a verba pelo total na semana da compra, e o pagamento da fatura só afeta o fluxo de caixa. Em **Posso comprar?**, o mesmo resumo acompanha a simulação do saldo futuro.

Em **Planejar → Reserva e viagens**, informe um valor total ou calcule pelo número de dias e o gasto do grupo por dia. Com **Incluir no fluxo de caixa** ativado, os itens da viagem já cadastrados abatem a provisão e mantêm seus próprios vencimentos. Com data definida, o restante é distribuído pelos dias da viagem. Se só informar o mês, o valor é separado no início do mês para preservar o dinheiro antes de recebimentos posteriores. As provisões entram no Extrato como previstas e deixam de aparecer após o período da viagem. O plano da reserva recalcula saques e devoluções considerando esses valores.

### Teto de novas compras no cartão

Em **Início** e **Cartões**, veja o teto estimado para uma compra extra feita hoje em uma parcela e paga integralmente pela sua conta. Por cartão, o cálculo usa o menor saldo projetado do vencimento da nova compra até o fim da previsão de 12 meses, preservando o plano da reserva e descontando a margem de segurança. O teto fica limitado ao crédito disponível e ao limite pessoal restante, quando configurado. Um déficit sem cobertura ou uma conciliação pendente na sua conta zera o teto.

O valor em destaque é o maior teto individual. Os cartões usam o mesmo caixa e os valores não se somam. Faturas e parcelas já lançadas entram na projeção de caixa e comprometem o limite conforme o saldo do cartão registrado no app. Para testar o calendário e o valor de cada parcela, use **Simular uma compra parcelada**. O simulador preserva o plano da reserva para as compras pagas pela sua conta e sinaliza parcelas fora do horizonte da previsão.

**Cartões → Faturas encontradas no Extrato** mostra lançamentos categorizados como fatura e gastos com descrições claras como “Banco Exemplo CC”. O app agrupa essas faturas pelo nome, mostra a primeira em aberto ou a última realizada e usa o lançamento existente no fluxo de caixa. Para calcular o teto de um cartão encontrado, abra **Completar dados** e confira o nome preenchido. Informe o limite, o dia de fechamento e o dia de vencimento. Salvar o cartão preserva as faturas e o saldo do Extrato.

## Entregas por etapa

| Etapa | Entrega, arquivos e validação |
| --- | --- |
| 1. Auditoria | Estrutura, persistência, pontos de dupla contagem e mudança de data documentados neste arquivo. |
| 2. Correções | Motor `js/finance.js`, adaptação de `index.html` e testes `tests/finance.test.js`. Cenários de déficit, trimestre de faturas, saldo negativo e movimentação interna. |
| 3. Backup e compatibilidade | `js/storage.js` preserva campos desconhecidos da base, chaves de origem e os dados sem migração de gravação. Backup JSON inclui o snapshot do usuário e restauração aditiva, com os conflitos mantendo a versão atual. |
| 4. ChatGPT e conciliação | `js/operations.js`, `js/workspace.js` e `docs/chatgpt.md`. Contexto por seleção, revisão de operações, conflito, idempotência, backup anterior, histórico e desfazer. Conciliação parcial deixa diferença explícita. |
| 5. Interface e painel | `index.html`, `v2.css` e `js/workspace.js`. Cinco abas, métricas principais, atalhos, privacidade local, temas, tabelas acessíveis e áreas seguras. |
| 6. Caixa, ciclos e envelopes | Calendário e gráfico diário, linha zero, simulação de vencimento, titularidade, salários de dias configuráveis e mês de orçamento distinto da data bancária. Limites mensais, semanais e por ciclo com alertas configuráveis. |
| 7. Cartões e projeção | A visão por cartão mantém as faturas e compras existentes. A consolidação mostra vencimentos, valores pendentes e limites seguros. Projeção de 12 meses, término de dívidas e simulador de compra com confirmação. |
| 8. Reserva, viagens e casal | Patrimônio baseado nos registros, marcação de reserva, reserva-alvo, motivos de resgate, modo recuperação, viagens e vínculos a parcelas. Visões por titular e consolidadas, com transferências entre contas individuais e conjunta. |
| 9. Relatórios e extras | Comparação planejamento/realizado, alertas determinísticos, marcação de compras por impulso e assinaturas, lista de desejos de 72 h, simulação de renda, metas por titular e importação CSV/OFX com classificação. |
| 10. Revisão | `tests/emulator.cjs` e `emulator/` testam uso no caminho do GitHub Pages, dois contextos autenticados, controles de acesso, conciliação e importação. Comandos no README. |

## Firebase e preservação

As regras publicadas na produção não estão no repositório. Foram analisados os acessos realizados pelo cliente e testadas regras de isolamento por UID no Emulator Suite. A configuração em `emulator/database.rules.json` é exclusiva de testes. Antes da publicação, compare no console Firebase as regras atuais para `users/{uid}`, verifique que as operações da aplicação são privadas e mantenha autenticação Google e o projeto existentes. Nenhum teste, ajuste de regras ou alteração de faturamento foi realizado na produção.

Backup e contexto têm usos diferentes. Backup é um arquivo privado para recuperação. Restauração adiciona registros ausentes e ignora conflitos após apresentar a contagem. Históricos restaurados preservam o registro de aplicação e a prevenção de repetição. Os comandos de desfazer dependem do histórico ativo e das versões vigentes dos registros. A revisão recusa o desfazer quando surgem alterações incompatíveis. Guarde arquivos de backup localmente.

## Validação da atualização

1. Inicie os emuladores e rode os testes do README. No emulador, use um usuário fictício.
2. Cadastre saldo e despesa cujo vencimento antecede o salário. Confira saldo negativo, primeiro déficit, caixa livre zero e recuperação. Simule outra data e confirme somente depois de revisar.
3. Cadastre acordo marcado como descontado na folha e um salário líquido. Vincule um recebimento do mês anterior a um ciclo e verifique que a data no extrato continua a mesma.
4. Cadastre uma compra parcelada e confirme a baixa da fatura. Compare o orçamento de categoria e o fluxo de caixa.
5. Informe saldo calculado de R$ 4.042,63 e saldo bancário de R$ 3.500,00. Explique uma parte e confira a pendência. Identifique o restante em nova conciliação e valide histórico e desfazer.
6. Exporte contexto, gere um arquivo conforme a documentação e importe. Teste arquivo inválido, alteração concorrente, reaplicação e desfazer. Em Configurações, exporte e restaure um backup fictício.
7. Revise temas, privacidade e navegação móvel. A emulação no Chromium cobre larguras de 320 a 1280 px. Valide Safari/iPhone e VoiceOver em dispositivo real antes de publicar.

## Limitações e decisões

- Foram preservados os dois saldos bancários do modo casal. A conta conjunta opcional tem saldo separado no mesmo UID. Contas adicionais além das três e colaboração entre UIDs independentes seguem como evolução do modelo. A categoria de titular Compartilhado mantém a divisão entre as duas contas legadas.
- O histórico patrimonial deriva de lançamentos, saldos iniciais e movimentações registradas. A corretora não é consultada. A base não registra preços históricos ou variações de mercado; informações desse tipo exigem cadastro separado. O rendimento percentual existente continua sendo uma estimativa.
- Envelopes representam tetos, e metas representam destinações planejadas. O motor de caixa inclui contas e compromissos lançados para evitar lançar automaticamente uma obrigação e seu pagamento duas vezes. Para reservar um valor com data certa, registre o compromisso previsto. Também vale para financiamentos sem vínculo de acordo ou parcelamento.
- Datas estimadas por ciclo usam dia nominal limitado ao último dia do mês. O salário legado da parceira conserva a estimativa no quinto dia útil, contando segunda a sexta. Não há integração com feriados. Valores previstos dependem da qualidade das datas e das estimativas registradas.
- A importação de extrato lê CSV de três colunas e OFX de transações. Para movimentações internas, use a conciliação com vínculo à conta ou investimento para manter a natureza do lançamento. Bancos com outros layouts podem adaptar o CSV gratuitamente.
- As conciliações aceitam data da movimentação até o dia do saldo informado e deixam pendências explícitas. O saldo informado é o saldo atual da conta.
- O teste automatizado confirma o funcionamento estático no caminho do GitHub Pages e autenticação com usuários fictícios. A publicação e a inspeção das regras publicadas dependem da revisão da titular.
