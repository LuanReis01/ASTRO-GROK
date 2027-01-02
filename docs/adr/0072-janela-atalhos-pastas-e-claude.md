# 72. Janela flutuante, atalhos, pastas e o Claude Code no PC

**Estado:** aceite (2027-01-01)

## Contexto

No PC faltavam quatro coisas: uma janela que se possa arrastar sem tirar o foco, atalhos para abrir o ASTRO, falar e parar, criar uma pasta vazia, e saber quando o Claude Code acaba ou precisa da pessoa. A [decisão 64](0064-ilha-no-topo-do-ecra.md) recusou a janela flutuante do navegador e uma aplicação própria; a ilha continua a ser só da conversa falada, sem se arrastar e com os cliques a passar através dela.

## Decisão

- **A janela flutuante é WPF, no mesmo agente.** Fica sempre à vista, arrasta-se, não aparece no Alt+Tab e não fica com o foco. Mostra o mesmo estado da ilha: a ouvir, a pensar, a falar, ou à espera. Lê-o em `/astro/pc/janela`, à parte da ilha, para não lhe tirar a vez. Nada escuta no PC.
- **Três atalhos, no PC:** Ctrl+Alt+A abre o ASTRO e pode trazer a janela para a frente; Ctrl+Alt+Espaço ouve o pedido, como `?ouvir`; Ctrl+Alt+P cala a fala e o pedido em curso, e deixa a escuta como estava. Falar e parar não tiram o foco, salvo se a página ainda não estiver aberta. O PC manda o atalho pela ligação que já abre; a página do dono tira-o uma vez, em `astro.shortcut.take`.
- **Criar uma pasta vazia é `mkdir` em `astro_pc`, nível 2.** As mesmas regras de criar um ficheiro: só nas pastas autorizadas, nunca substitui, e o caminho completo aparece no pedido. Não entra nas rotinas.
- **O Claude Code no PC vigia-se sozinho.** De 20 em 20 segundos o ASTRO pede `claude`, nível 1. O agente lê só o estado das sessões em `~/.claude/projects`: a trabalhar, à espera da pessoa, ou acabou. O texto da sessão não sai do PC. A primeira leitura só guarda o estado. Quando passa a precisar da pessoa, ou acaba, o aviso segue como os outros, e cala-se com o travão.

## Alternativas

- **Atalhos na página:** só funcionam com a página à frente.
- **Ler a sessão do Claude Code:** traria texto de fora sem necessidade. O estado chega para avisar.
- **Meter a janela na ilha:** a ilha some no fim da fala e deixa passar os cliques. Arrastar pede outra janela.

## Limitações

- Os atalhos e a janela só existem no Windows. O desenho e o foco testam-se em `tests/windows/astro-pc.test.ts`.
- Se outro programa já tiver o mesmo atalho, o Windows não o entrega ao ASTRO.
- Sem sessão recente, o estado do Claude Code pode dizer só que o processo está ou não a correr.
