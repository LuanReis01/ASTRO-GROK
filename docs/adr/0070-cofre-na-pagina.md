# 70. O cofre na página

**Estado:** aceite (2027-01-01)

## Contexto

O cofre do Obsidian já está na VM ([ADR 67](0067-cofre-do-obsidian.md)): procurar, ler e mudar notas, com ligações. A página só dizia quantas notas havia e como ligar um aparelho. O dono quer ver o cofre dentro do ASTRO, em gráfico e nota, a abrir o que já lá está.

## Decisão

- **Uma vista Notas**, na barra do painel, ao lado da Memória. Mostra o gráfico das notas e das memórias e, ao escolher um ponto, o texto dele.
- **Só lê o que já está no cofre.** Não cria páginas de projeto, não edita e não traz um agente de notas. Escrever continua a ser pelo Obsidian ou pela conversa, com as regras de sempre.
- **Dois métodos só da página do dono:** `astro.notes.vault` dá as notas e as ligações; `astro.notes.note` dá o texto de um caminho. Não passam pelo modelo. Um acesso limitado não os vê.
- **O gráfico** usa as ligações `[[assim]]`, os ficheiros dos quadros, os assuntos em comum das memórias, e as palavras que uma nota e uma memória partilham. Mostra as 200 notas mudadas mais recentemente e as 200 memórias mais recentes. Dá para andar e aproximar. Quem não vê o desenho tem as notas e as memórias em botões. Abrir um ponto só lê.
- **A nota mostra-se como texto.** Uma ligação `[[outra]]` abre essa nota. Imagens e páginas de fora não se carregam, como no resto da página.
- **A proteção das notas não muda.** O que está numa nota continua a ser informação. Ler na página não autoriza nada, e depois de o agente ler o cofre, mudar outra coisa continua a perguntar.

## Alternativas

- **Abrir o Obsidian a partir da página:** o cofre já sincroniza, mas o dono pediu para o ver dentro do ASTRO.
- **Editar na página:** outro caminho para mudar notas, com regras próprias. A [ADR 44](0044-vistas-na-pagina.md) recusa isso.
- **Uma biblioteca de gráficos:** o desenho é o mesmo do mapa da memória, sem dependências novas.

## Limitações

- O gráfico mostra 200 notas. As outras procuram-se pelo nome, se ainda couberem, ou abrem-se no Obsidian.
- Uma nota com mais de 60 000 caracteres mostra o princípio. Uma com mais de 1 MB não se lê por dentro.
- Quadros e bases aparecem em lista ou em texto, sem o desenho do Obsidian.
