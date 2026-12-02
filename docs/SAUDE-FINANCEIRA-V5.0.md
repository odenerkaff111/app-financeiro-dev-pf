# Indicadores do painel PF

## Saúde financeira

O medidor mostra a posição atual da pessoa física. Na opção **Entender minha nota**, cada regra apresenta os pontos obtidos e a base do cálculo.

| Regra | Pontos | Cálculo |
| --- | ---: | --- |
| Essenciais do mês | 40 | Proporção em reais dos essenciais do mês já pagos. Inclui os compromissos essenciais agendados e as recorrências com valor conhecido. Uma despesa cancelada fica fora. |
| Pagamentos em dia | 15 | Parcela das obrigações com vencimento e data de baixa conhecidos, considerando os últimos 90 dias e atrasos antigos em aberto. |
| Fôlego financeiro | 15 | Recursos em contas e investimentos em relação a três meses de custo essencial. |
| Compromissos próximos | 15 | Cobertura das obrigações em atraso e dos próximos 30 dias por saldo e renda prevista. |
| Dependência de crédito | 9 | Considera a participação dos empréstimos nas entradas e o uso recente de Pix no crédito. |
| Hábito de guardar | 6 | Aportes realizados no mês. |

A classificação é Crítica até 39, Atenção de 40 a 59, Em equilíbrio de 60 a 79 e Saudável de 80 a 100. Limite próprio negativo ou pendência há 30 dias restringe a pontuação a 39. Quando todos os essenciais registrados do mês foram pagos, o piso é 40 mesmo nessas condições. Outras pendências ou insuficiência de recursos para os próximos 30 dias limitam a 59. As regras sem evidência ficam sem pontos. Sem dados suficientes a tela informa isso.

## Seu mês e próximas faturas

O saldo principal soma dinheiro em contas PF, espécie e limites próprios informados, inclusive negativos. A projeção do mês atual parte apenas do dinheiro em conta e acrescenta as entradas pendentes e desconta as saídas e o planejamento do mês. Os atrasados anteriores aparecem na sua própria linha. Meses encerrados mostram o fluxo efetivo e meses futuros mostram o resultado das previsões daquele mês. Repasses liquidados entre uma conta PJ e uma conta PF entram no fluxo PF pela direção da conta pessoal.

O seletor das faturas começa em **Agora**, com as vencidas abertas e a próxima de cada cartão. Escolher um mês mostra as faturas com vencimento nele. O detalhe conserva os itens, pagamentos e a situação de cada fatura.

## Juros e encargos

O painel PF oculta este cartão. O cálculo em `chargeSummary` e os componentes `ChargeCard` e `ChargeDetails` continuam disponíveis em `src/lib/dashboard/financial-awareness.ts` e `src/components/dashboard/FinancialAwareness.tsx`. Para reexibir, monte o cartão e abra o detalhamento na ação de consulta. Os testes cobrem os encargos pagos, pendentes e a distribuição de centavos entre parcelas.

## Acesso pelo dispositivo

O primeiro acesso exige as credenciais da conta e o cadastro de um PIN de seis dígitos. O aplicativo solicita o PIN ao reabrir, ao voltar do segundo plano e após cinco minutos de inatividade. A sessão fica cifrada com AES-GCM. O servidor libera a chave mediante o identificador aleatório de dispositivo em cookie HttpOnly e o PIN. A quinta tentativa incorreta bloqueia esse dispositivo até novo login. O nome da saudação pode ser alterado em **Configurações → Nome de exibição**.
