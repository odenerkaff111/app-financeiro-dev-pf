# Saúde financeira e próximos vencimentos — v5.0

O dashboard passa a mostrar um indicador pessoal de saúde financeira, juros e encargos identificados e as próximas faturas, mantendo a aparência branca, azul e dourada e a navegação existente. A atualização atua no dashboard PF; o modo PJ continua separado.

## Próximas faturas

O resumo de cartões mostra a posição de hoje: todas as faturas vencidas ainda abertas e o próximo vencimento aberto de cada cartão. Selecionar novembro permite ver a cobrança de dezembro. As parcelas dos meses seguintes não são acumuladas no valor da próxima fatura.

O dia do vencimento indica **Vence hoje**; o dia seguinte indica **Em atraso** enquanto houver saldo pendente. Ao pagar, a próxima cobrança passa a aparecer. O histórico identifica **Pago em dia**, **Pago com atraso** ou **Pago — data não informada**, conforme a baixa registrada. Cartões arquivados com cobrança pendente continuam visíveis. O detalhe de cada cartão e o gerenciamento de faturas conservam os itens e os demais meses.

## Juros e encargos

- **Já pagos no mês:** componentes identificados nas despesas e parcelas efetivamente pagas, pela data de pagamento em São Paulo.
- **Contratados, ainda a pagar:** componentes das parcelas futuras ou vencidas em aberto, independentemente do filtro mensal.
- O capital recebido por empréstimo não é juros. O pagamento da fatura não duplica os componentes dos itens.
- Encargos totais de um parcelamento são distribuídos entre as parcelas com precisão de centavos. Uma alocação explícita por parcela tem preferência.
- Uma diferença de preço ou de saldo não é presumida como juros. Encargos capitalizados numa dívida também não comprovam que foram pagos.
- Operações antigas sem discriminação e faturas parcialmente pagas sem alocação aparecem como limitação. Não estimamos valores ausentes.

O detalhe explica a origem dos valores e permite conferir cada parcela. A composição pode incluir juros, multa, tarifa e IOF quando o comprovante só fornece o custo total.

## Regras da saúde financeira — Kyra 1.0

O indicador usa a posição atual, até 90 dias de histórico e os próximos 30 dias de compromissos. O filtro mensal continua controlando os demais indicadores mensais. É uma regra pessoal explicável, não um score de crédito bancário nem um modelo preditivo validado.

| Regra | Peso | Cálculo |
|---|---:|---|
| Pagamentos em dia | 25 | Proporção de contas e faturas pagas dentro do prazo; pendências antigas em atraso também entram |
| Fôlego financeiro | 25 | Saldo positivo em contas e investimentos dividido por três meses de custo essencial, limitado ao peso |
| Compromissos próximos | 25 | Saldo em contas e renda prevista divididos pelos compromissos vencidos e dos próximos 30 dias, limitado ao peso |
| Dependência de crédito | 15 | Pix no crédito/parcelado recente zera este item; outros empréstimos reduzem os pontos pela participação entre as entradas de renda e empréstimo |
| Hábito de guardar | 10 | Aporte efetivo em investimento no mês atual |

Faixas: **0–39 Crítica**, **40–59 Atenção**, **60–79 Em equilíbrio**, **80–100 Saudável**.

Um atraso de 30 dias ou mais, ou limite de cartão próprio negativo, limita a nota a 39. Atrasos menores ou cobertura projetada insuficiente limitam a nota a 59. Crédito disponível não é dinheiro em conta. Investimentos podem exigir resgate; renda prevista pode atrasar.

Sem base para uma regra, seu peso é excluído e os demais são normalizados. Para exibir a nota são necessários pelo menos 70 pontos de pesos conhecidos, três movimentações recentes e uma conta ativa. Dívidas sem agenda, compromissos sem data e conciliações pendentes são avisos explícitos. Poucos registros não comprovam boa saúde financeira.

## Instalação

O ZIP inclui `Instalar.ps1`, `Restaurar.ps1`, `patch.json` e os arquivos em `codigo/`. Execute o instalador com o caminho do projeto em `-Repositorio` e o caminho do pacote em `-Pacote`. `-Iniciar` abre o servidor após as verificações. Feche o servidor anterior com Ctrl+C antes da instalação para evitar conflito de porta ou arquivos em uso.

O instalador confere todos os arquivos antes da primeira substituição, aceita CRLF e BOM, cria backup das versões anteriores e executa TypeScript, os testes dos indicadores e a compilação. Se houver falha após a cópia, tenta restaurar os arquivos do pacote. Edições posteriores desconhecidas não são sobrescritas pela restauração. `.env.local`, `.git`, dependências do projeto e os demais arquivos não fazem parte do patch.

Nenhuma migração ou alteração de esquema é necessária. A instalação não executa SQL nem modifica os saldos. Ajustes pessoais de lançamentos feitos nesta conversa já foram registrados no Supabase e não são repetidos pelo instalador.

O pacote também atualiza Next.js e eslint-config-next de 16.4.3 para 16.4.6, uma correção pontual de segurança indicada pela auditoria npm. As dependências são fixadas e o lockfile atualizado é incluído. Referência da versão: https://github.com/vercel/next.js/releases/tag/v16.4.6

## Verificação

```powershell
npm run typecheck
node tests/run-financial-awareness-tests.mjs
node tests/run-financial-awareness-ui-tests.mjs
node tests/run-modern-dashboard-tests.mjs
node tests/run-card-statements-tests.mjs
npm run build
```

Na aplicação, confira: fatura de dezembro visível com novembro selecionado; nota e regras; detalhes dos encargos pagos e futuros; ocultação dos valores; situação após vencimento e após pagamento. O menu de navegação não é alterado.
