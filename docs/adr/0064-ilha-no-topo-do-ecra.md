# 64. O ASTRO no topo do ecrã do PC

**Estado:** aceite (2026-12-31)

## Contexto

No PC, o ASTRO ouve com a janela minimizada. Quem fala com ele não via se estava a ouvir, a pensar ou o que tinha percebido. O dono escolheu, entre três imagens, uma "ilha": o eclipse pequeno ao centro, em cima, com uma linha do que ouviu e do que responde.

## Decisão

- **Desenha-a o agente do Windows.** Uma página não escolhe onde aparece nem fica por cima das outras janelas. É WPF, que já vem com o Windows, num fio à parte do que recebe ordens.
- **Só aparece durante a conversa falada,** e desaparece 3 segundos depois da resposta. À espera do nome não há nada no ecrã. Com a página do ASTRO à frente também não, porque ali já se vê o eclipse.
- **Não atrapalha.** Os cliques passam através dela, não tira o foco a ninguém e não aparece em apresentações nem em jogos em ecrã completo exclusivo.
- **A página diz o que mostrar, e o PC vem buscá-lo** pela ligação que ele próprio abre, com a chave que já tem. Nada escuta no PC.
- **O texto não fica guardado,** nem na VM nem no PC. Se a página se fechar a meio, a ilha desaparece em 75 segundos.
- **"Esconde a ilha" e "mostra a ilha"** desligam-na e ligam-na, na ação `island` de `astro_pc`. Vem ligada.

## Alternativas

- **Janela flutuante do navegador (Picture-in-Picture):** exige um clique de cada vez e o utilizador é que a coloca. Uma janela WPF à parte, que se arrasta e não tira o foco, está na [decisão 72](0072-janela-atalhos-pastas-e-claude.md).
- **Uma aplicação própria (Electron, Tauri):** mais uma instalação e mais memória, só para isto.
- **Ordens normais do agente:** uma tarefa demorada tapava a ilha, porque ele cumpre uma de cada vez.

## Limitações

- Aparece no monitor principal.
- O que se diz fica à vista de quem estiver a ver o ecrã, também numa partilha de ecrã.
- Uma conversa falada noutro computador também aparece neste.
- O brilho segue o estado, e não o volume da voz.
- O desenho só se testa no Windows (`tests/windows/astro-pc.test.ts`).
