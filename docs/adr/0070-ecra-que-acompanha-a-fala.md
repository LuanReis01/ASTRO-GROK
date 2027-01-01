# 70. O ecrã que acompanha a fala

**Estado:** aceite (2027-01-01)

## Contexto

O painel ao lado do Eclipse ([ADR 68](0068-painel-ao-lado-do-eclipse.md)) já mostra agenda, tarefas e avisos. Faltava o ecrã seguir o que o ASTRO está a dizer: cartões de tempo, agenda, tarefas e notícias no momento da frase, a ilha com três formas, e os widgets que o painel ainda não tinha. A logo, a voz e o ecrã só com o Eclipse, parado, ficam como estão.

## Decisão

- **Os cartões seguem a frase que se está a dizer.** Enquanto o ASTRO fala, a página lê a frase actual e acende o cartão do assunto: tempo, agenda, tarefas ou notícias. Sem assunto reconhecido, não aparece cartão. Com o painel fechado, os cartões surgem por baixo do Eclipse e saem quando a fala acaba. Com o painel aberto e espaço, acende-se o widget correspondente.
- **Os cartões e os widgets só lêem o que já existe.** Tempo, notícias e o que está a tocar passam a ter métodos só de leitura para a página do dono (`astro.weather.get`, `astro.news.get`, `astro.pc.playing.get`). Não passam pelo modelo, não gastam quota e não abrem integração nova. Os títulos de outras pessoas mostram-se como texto.
- **O painel ganha tempo, temporizadores, casa e música,** ao lado da agenda, das tarefas e dos avisos. Os temporizadores continuam também no ecrã só com o Eclipse, como na [ADR 63](0063-cambio-e-temporizadores.md). A casa no widget só lê; ligar e desligar continua em Dispositivos, com a mesma ferramenta e o mesmo nível.
- **A ilha tem três formas, escolhidas neste aparelho:** compacta (a de agora), conversa (a frase com mais espaço) e o meu dia (tempo, agenda, tarefas e notícias, com a frase por cima). Continua a aparecer só durante a conversa falada, com a página tapada, a deixar passar os cliques e sem tirar o foco ([ADR 64](0064-ilha-no-topo-do-ecra.md)). Sem o agente do PC actualizado, fica a forma compacta.
- **O ecrã só com o Eclipse, parado, não muda.** A escolha da forma da ilha fica na barra lateral, com o painel.

## Alternativas

- **Cartões sempre à vista no ecrã só com o Eclipse:** o dono quer esse ecrã vazio quando ninguém fala.
- **A ilha a receber cliques para mudar de forma:** deixava de ser uma ilha que não atrapalha.
- **Um widget que mexe na casa ou na música:** repetia Dispositivos e as acções do PC; o pedido continua na conversa ou na vista.

## Limitações

- A frase tem de trazer uma palavra do assunto. "Está fresco" sem "tempo", "frio" ou "graus" não acende o cartão do tempo.
- Sem cidade guardada, o widget do tempo pede para a dizer. Sem PC ligado, o da música di-lo.
- As notícias do widget são as da manhã, ou as que já estavam lidas. Não se lê o Google outra vez só para o painel.
- A forma da ilha no PC só muda depois de actualizar o agente do Windows.
