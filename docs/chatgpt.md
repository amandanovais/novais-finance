# NovAI$ — intercâmbio por arquivo com o ChatGPT

O arquivo de contexto possui esquema `novais-context/1`. O usuário escolhe os dados e anexa o arquivo à conversa. O NovAI$ não consulta o ChatGPT diretamente. Use o que foi selecionado e peça esclarecimento se faltar informação. Saldos são da data da exportação. Datas de movimentações são bancárias, e `budgetMonth` é o mês orçamentário.

## Resposta com alterações propostas

Gere um único objeto JSON, com o esquema abaixo. Copie `exportId` e `baseRevision` do contexto. Crie `batchId` e um `id` diferente para cada operação. Use letras ASCII, números, hífen ou sublinhado para IDs. Use IDs de categoria, cartão, investimento e transação exatamente como exportados. Incluir de 1 a 100 operações, sem campos adicionais. Um arquivo já aplicado mantém seu identificador registrado mesmo quando desfeito. Qualquer mudança no estado financeiro exige um novo contexto.

```json
{
  "schema": "novais-operations/1",
  "exportId": "copie-o-id-do-contexto",
  "baseRevision": "copie-o-hash-SHA-256-do-contexto",
  "batchId": "lote-novo",
  "operations": [
    {
      "id": "operacao-nova",
      "type": "createTransaction",
      "desc": "Produtos para pets",
      "amountCents": -15000,
      "date": "2026-06-08",
      "category": "pets",
      "owner": "me",
      "status": "realized"
    }
  ]
}
```

Em operações, valores são inteiros em centavos sempre. Em partes legadas do contexto, campos como `amount`, `limit` e `installmentAmount` estão em reais. Evite nomes de titulares, credenciais, números de conta ou de cartão nos textos livres.

| `type` | Campos além de `id` e `type` |
| --- | --- |
| `createTransaction` | `desc`, `amountCents` (negativo para despesa, positivo para receita ou estorno), `date`, `category`. Opcionais `owner`, `splitMe`, `status` (`realized` ou `planned`), `kind` (`income`, `expense` ou `refund`), `budgetMonth`, `cycleId`. |
| `editTransaction` | `transactionId` e pelo menos um de `desc`, `amountCents`, `date`, `category`, `budgetMonth`, `cycleId`. Mantenha o sentido original do valor. |
| `confirmPayment` | `transactionId` para despesa pendente e `date` opcional. Para cartão, use `cardId`, `invoiceKey` e `date`. |
| `confirmReceipt` | `transactionId` de uma entrada prevista e `date` opcional. |
| `createInstallment` | `cardId`, `desc`, `amountCents` total positivo, `date`, `category`, `installments` de 1 a 120; opcionalmente `owner` e `splitMe`. Inclua os juros no total, se houver. |
| `reconcile` | `date` de hoje, `targetCents` igual ao saldo observado e `items` de 0 a 30 operações. Opcional `owner`. Cada item tem `type` e dados de `createTransaction`, `transfer` ou `investmentMove`, sem `id`. O titular é herdado da conciliação. O item pode trazer a própria data bancária até hoje e, se omitida, usa a data da conciliação. |
| `transfer` | `owner`, `toOwner` distintos (`me`, `partner` ou `joint`, quando a conta estiver habilitada), `amountCents` positivo, `date`; opcional `desc`. |
| `investmentMove` | `investmentId`, `movement` (`aport`, `withdraw` ou `yield`), `amountCents` positivo e `date`. Opcionais `owner` e `desc`. Use `reserveRepayment: true` para um aporte que devolve dinheiro à reserva. Use `yield` para rendimento que ficou aplicado, fora do caixa e da conciliação bancária. |
| `editInvestmentMove` | `movementId` da movimentação registrada, `amountCents` positivo, `date` até hoje e `notes` opcional. Use `asYield: true` para corrigir um aporte ou uma devolução que, na verdade, foi rendimento aplicado. A operação remove a antiga saída de caixa e atualiza o controle da reserva. |
| `removeInvestmentMove` | `movementId` da movimentação lançada por engano. Exclui a movimentação e o lançamento bancário vinculado, quando houver. A operação fica disponível para desfazer no histórico. |
| `createBudget` | `category`, `amountCents` positivo, `period` (`monthly`, `weekly` ou `cycle`), opcional `thresholds`, por exemplo `[50,75,90,100]`. Atualiza o limite se ele já existir para a categoria e o período. |
| `createGoal` | `desc`, `amountCents` positivo, opcionais `date` para prazo e `owner`. |
| `updatePlan` | Um ou mais de `marginCents`, `weeklyCapCents`, `weeklyLivingCents`, `reserveCents` (zero ou positivo) e `cycle`, que contém `id`, `name`, `owner`, `day` de 1 a 31, `amountCents` líquido positivo, `estimate` booleano. |

Titular padrão é `me`. Quando a conta conjunta está ativa, `joint` se refere ao saldo separado do casal. No modo casal, `partner` se refere à segunda conta e `shared` divide lançamentos de receita ou despesa conforme `splitMe` (inteiro de 0 a 100, padrão 50). Datas devem estar em `AAAA-MM-DD`. `budgetMonth` e `invoiceKey` usam `AAAA-MM`; a chave da fatura se refere ao mês de **fechamento**. Pagamentos e recebimentos realizados não podem ter data futura.

Na conciliação, registre apenas movimentos reconhecidos. Uma diferença sem explicação permanece explícita. Não invente uma despesa, uma receita ou um ajuste para completar a diferença. Pagar uma fatura move caixa; para compras registradas no cartão, mantenha a categoria original da compra. Aportes, resgates e transferências mudam saldos e não são salários nem despesas de consumo.
