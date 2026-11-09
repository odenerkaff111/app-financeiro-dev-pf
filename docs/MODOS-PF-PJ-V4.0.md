# Kyra — modos Pessoa Física e Pessoa Jurídica v4.0

## Uso

O seletor no cabeçalho alterna entre Pessoa física e Pessoa jurídica. Cada modo
consulta seu próprio conjunto de contas, movimentações, faturas e dívidas.
Não existe painel geral. A conta C6 já classificada como PJ permanece na empresa.
O menu móvel continua fixo no rodapé. O chat existente permanece no modo PF.

Em PJ: Painel, Contas, Movimentações, Notas, Prazos e Empresa. Dívidas e empréstimos
ficam acessíveis pelo painel e por Contas. Valores podem ser ocultados pelo olho.

- Contas e cartões: saldo, crédito disponível e conferência de saldo auditada.
- Movimentações: serviços recebidos/a receber, despesas pagas/a pagar, assinaturas
  mensais, compras parceladas no cartão PJ e pagamento das faturas.
- Transferências e retiradas mantêm a origem PJ e o destino escolhido; não viram
  receita ou despesa. Uma retirada para PF não soma os dois patrimônios no painel.
- Dívidas: valor inicial, saldo projetado, pagamentos, parcela, percentual pago,
  encargos e vencimento. Juros seguem exclusivamente os parâmetros informados.
  O recebimento de empréstimo aumenta o caixa e não é receita de serviços.
- Orçamentos de regularização não geram dívida enquanto estão em análise.
  Ao contratar, a criação de conta a pagar ou parcelamento precisa ser marcada.
  Concluir um prazo não paga sua movimentação financeira.

## Notas e reconciliação

Cadastre notas emitidas ou recebidas, competência, emissão, contraparte, valores
bruto/líquido, retenções informadas, situação e chave. É arquivo documental:
não emite notas, não calcula tributos e não confirma declarações entregues.

Guarde PDF e XML originais de até 10 MB cada. O XML reconhecido preenche os campos
para revisão. Não apaga nem reescreve o original. O armazenamento é privado,
com acesso por usuário/grupo autorizado e verificação SHA-256 nos downloads.
Arquivar uma nota preserva seus arquivos e permite restaurá-la. Não há exclusão
permanente dos originais pela interface. Guarde também sua própria cópia externa.

Registrar uma NF não cria receita automaticamente. Vincule um recebimento já
existente ou marque explicitamente criar receita prevista. Valor financeiro
vinculado diferente do líquido da nota fica como "Valor a conferir". Cancelar
uma NF não estorna recebimento e liquidar recebimento não muda a situação fiscal.

A conferência histórica usa a abertura informada e permite localizar meses sem
notas. Ausência de arquivo não comprova ausência de faturamento ou regularidade.
Exportação CSV e ZIP inclui documentos originais, notas.csv, movimentacoes.csv e
explicação das datas. Notas usam competência; movimentações usam occurred_on,
com vencimento e pagamento em colunas próprias. Inclui cancelados e arquivados
para conferência. Até 100 arquivos e 50 MB por ZIP; use períodos menores se preciso.

## Perfil fiscal e fontes automáticas

Preencha CNPJ, abertura, município/UF do endereço empresarial, regime e sua vigência.
Não é possível inferir o município fiscal pela residência do responsável.
A situação inapta é uma informação do responsável, não uma consulta de regularidade.
A data de consulta cadastral fica vazia até uma consulta efetivamente realizada.

O Supabase consulta fontes públicas diariamente às 8h de Brasília, mesmo com o app
fechado; processa respostas a cada 5 minutos. "Conferir agora" usa cache de 30 min.
O aplicativo mostra a última consulta, cobertura, erros e referências alteradas.
Falha de acesso ou formato mantém os dados anteriores e sinaliza o problema.

Cobertura inicial: datas publicadas na Agenda Tributária para DAS de ME/EPP,
PGDAS-D, DEFIS quando reconhecida explicitamente e DCTFWeb (declaração).
São referências para revisão, sem valores de tributos nem criação automática de
contas a pagar. Não cobre todas as obrigações federais, estaduais ou municipais,
nem DAS-MEI, eSocial ou obrigações específicas de cada atividade. Datas de períodos
não publicados não são presumidas. Mudança de data oficial pede revisão dos prazos
que você já adicionou. Notícias não recebem vencimentos inventados.

Comunicados do Simples são acompanhados. BHISS é uma referência municipal apenas
se o município fiscal cadastrado for Belo Horizonte/MG; falhas de acesso são
exibidas. Outros municípios exigem a fonte própria e prazos cadastrados manualmente.
O sistema não acessa gov.br, certificado digital, caixa postal fiscal nem consulta
pendências privadas do CNPJ. Não comprova que a empresa está regularizada.
Não solicite nem guarde a senha gov.br nesta ferramenta.

Fontes públicas conferidas em 08/11/2026:
- https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/
- https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/TodasNoticias.aspx
- https://prefeitura.pbh.gov.br/fazenda/bhiss
- https://www.gov.br/pt-br/servicos/consultar-dividas-e-pendencias-fiscais

## Instalação e Supabase

A estrutura e os agendamentos foram aplicados no Supabase conectado. Os saldos,
394 movimentações e 14 dívidas existentes permaneceram com os mesmos valores e
situações na verificação antes/depois. Nenhuma nota, orçamento ou obrigação fiscal
particular foi inventada. Importe seus próprios documentos e preencha o perfil.

O ZIP atualiza os arquivos do projeto v9, com backup e reversão se os testes ou
build falharem. Preserva .env.local e .git. Não instala dependências novas nem
executa migrations remotas no PC. Os SQLs acompanham o código para histórico e
reprodução em outro projeto. Nesse caso use Supabase CLI/migrations; requer
pg_cron e pg_net. Não exponha service_role no navegador.

Se npm run dev estiver rodando, pare com Ctrl+C antes de instalar. O instalador
valida arquivos conhecidos, dependências, testes, TypeScript e build, depois inicia
o aplicativo com -Iniciar. Editados localmente fora das versões conhecidas fazem
o instalador parar antes de sobrescrever. A reversão local não remove o esquema
PJ do Supabase nem seus documentos. Nunca use git push --force para esta atualização.

## Validação

- 24 testes PostgreSQL locais: isolamento PF/PJ, permissões, parcelas, saldos,
  repetição de requisições, notas sem receita duplicada, orçamentos, recorrências,
  transferência, pagamento de fatura e leitura conservadora das fontes oficiais.
- 8 testes de valores/arquivo/CNPJ e 6 testes da API de documentos: acesso,
  original preservado, download privado, integridade e repetição de upload.
- Testes existentes de finanças, faturas, gráfico anual, dashboard e chat.
- TypeScript e build de produção. Inspeção visual com dados fictícios em desktop
  e celular; XML importado e prazo editado/salvo. Os testes não inserem dados de
  demonstração no Supabase real. A prévia de testes não acompanha o instalador.
- Instalador e fluxo Git simulados em Linux, sintaxe PowerShell analisada;
  execução nativa de Windows será feita no seu PC.
