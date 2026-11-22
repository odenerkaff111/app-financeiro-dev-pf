# Validação da atualização v5.0

Base: repositório `odenerkaff111/app-financeiro-dev-pf`, commit `1ed65a2ce4eabd5610d67c5905154f4752ada62b`. Os quatro arquivos de dashboard correspondentes no backup anexado são idênticos à base do GitHub.

## Resultado

- TypeScript sem erros.
- 49 testes novos de juros, encargos, score e próximas faturas aprovados.
- 7 testes novos de renderização, privacidade e avisos aprovados.
- 29 testes existentes do dashboard moderno aprovados.
- 21 testes existentes de faturas aprovados.
- 14 testes existentes do histórico e gráfico anual aprovados.
- 8 testes existentes do núcleo PJ aprovados.
- Total: 128 testes de aplicação aprovados.
- Compilação de produção aprovada com Next.js 16.4.6, incluindo as rotas PF/PJ.
- Auditoria npm das dependências de produção: nenhum alerta na versão final.

## Instalador e restauração

O instalador foi executado com PowerShell 7.4.6 em Linux, incluindo uma execução integral com TypeScript, testes e compilação reais. Também foram feitas 14 verificações de comportamento, com os comandos de compilação simulados nos cenários de cópia e falha:

1. Conferência sem alterar arquivos e caminhos com espaços.
2. Cópia e backup pelo PowerShell.
3. Integridade dos arquivos entregues.
4. Preservação da configuração, do Git e de arquivos alheios ao pacote.
5. Reinstalação de dependências quando package.json ou lockfile mudam.
6. Reinstalação idempotente.
7. Restauração dos arquivos originais e remoção dos novos.
8. Compatibilidade com CRLF e BOM.
9. Bloqueio de alterações locais desconhecidas antes da primeira substituição.
10. Bloqueio de arquivo base ausente.
11. Restauração automática após falha simulada na compilação.
12. Instalação de preparação para conferir edição posterior.
13. Bloqueio de restauração que apagaria uma edição posterior.
14. Bloqueio de pacote com hash corrompido.

Os scripts usam sintaxe compatível com Windows PowerShell 5.1, mas não foram executados em uma máquina Windows nesta validação.

## Limites da verificação visual

A prévia de navegador deste ambiente não iniciou porque acrescentou a opção `--host`, incompatível com o comando de desenvolvimento do Next.js. A rota temporária de teste foi removida. A renderização dos componentes, os rótulos acessíveis e a ocultação de valores foram verificados por testes automatizados, mas não há confirmação visual em navegador ou sessão autenticada nesta entrega.

O CSS inclui adaptações para desktop e celular. Nenhum arquivo do menu de navegação foi alterado. Dados financeiros reais, credenciais, configuração local, dependências instaladas e arquivos gerados de compilação não fazem parte do ZIP.
