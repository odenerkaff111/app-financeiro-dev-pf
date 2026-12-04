# Kyra V10 — revisão diária, regras, projeção e acesso

## Operação

- Movimentações > Revisão diária: conferir cada item do extrato, inclusive importados/matched desde a ativação da conciliação. A revisão não bloqueia a navegação. Um item alterado pelo banco volta à fila. A conclusão consulta novamente as pendências no servidor.
- Regras financeiras: associações configuráveis, por PF/PJ e direção, com comparação exata ou por palavras inteiras. A regra é uma sugestão; candidatos a conciliação e devoluções existentes têm prioridade. Apenas despesas já importadas com regra exata aprendida podem ter nome/categoria ajustados automaticamente. Receitas e empréstimos exigem contexto e confirmação. A regra de credor impede a classificação automática por salário do provedor.
- Caixa: saques permanecem transferências. O registro de gasto em espécie exige data, valor, categoria e saldo suficiente. A chave de requisição evita duplicação em reenvio.
- Projeção: completo por padrão; compromissos do mês e atrasados essenciais/faturas; parcelas comuns antigas não entram no resultado atual, mas continuam na dívida. Quando há valor e agenda parcelada válidos, o motor estima a parcela corrente ausente. Despesas variáveis são estimadas por categoria a partir do mês anterior, deduzindo o que já foi registrado e as previsões. Orçamento explícito e estimativa não somam duas vezes. Meses encerrados preservam o histórico. Valores sem data ou histórico insuficiente são sinalizados.
- Cenários: Completo, Planejado e Sem dívidas comuns. Adiar afeta somente Planejado daquele mês, sem dar baixa na obrigação. Faturas e financiamento do carro não são removidos pela simulação Sem dívidas comuns.
- Acesso: primeira autenticação com a senha da conta, cadastro do CPF e PIN de seis dígitos. Em aparelho cadastrado, PIN automático; em outro, CPF e senha da conta. O PIN é apenas desbloqueio local protegido pelo servidor, nunca substitui a senha global. CPF armazenado como HMAC com segredo privado, máscara local e acesso de servidor. Dispositivo é bloqueado ao ocultar, fechar ou ficar inativo; a recuperação/troca de conta é explícita. Usuários com PIN anterior podem cadastrar CPF em Configurações > Acesso e CPF, sem recriar o PIN.
- Notificações: usa o agendamento push existente. O link da notificação passa a abrir a revisão. Não muda a frequência do Pluggy nem ativa novos serviços pagos.

## Instalação

A migration `20261203124000_kyra_review_rules_projection_identity.sql` exige as migrations Pluggy/PIN já instaladas. É aditiva e executada em transação. Ela não modifica credenciais, agenda de sincronização ou lançamentos históricos. A instalação personalizada das regras e alteração administrativa de e-mail são operações distintas, executadas pelo instalador externo. Não use `supabase db push` indiscriminadamente: o histórico remoto contém divergências anteriores a esta entrega.

## Validação

Antes de publicar, execute o typecheck, testes do pacote e build. Após aplicar a migration e as regras do grupo, execute `supabase/tests/kyra_v10_smoke.sql`. O teste SQL encerra com rollback e verifica permissões, isolamento, CPF, regras e formato da fila. O procedimento de aceite de autenticação requer o aparelho real do usuário (primeiro login, PIN, fechar/reabrir, troca e recuperação); não use PIN de produção em testes automatizados.

A operação bancária de recebimento da Dirce de R$ 200 já foi conciliada no banco existente em etapa anterior. Esta versão não recria esse recebimento. Compras em espécie precisam do valor confirmado; não se presume que todo o saque foi gasto em uma única compra.
