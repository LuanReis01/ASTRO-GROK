# 70. Contradições, resumos e procura nas conversas

**Estado:** aceite (2027-01-01)

## Contexto

A memória guardava factos que se contradiziam sem os mostrar ([ADR 5](0005-factos-e-pesquisa.md)). A revisão no fim da conversa apagava as mensagens e não deixava um resumo ([ADR 15](0015-rever-a-conversa.md)). Na página, a lista de conversas só procurava o título ([ADR 68](0068-painel-ao-lado-do-eclipse.md)). O modelo já podia procurar o texto com `sessions_search`.

## Decisão

- **Duas memórias ativas que não podem ser as duas verdade aparecem juntas** na página, em Memória. A deteção é local, sem modelo: o mesmo assunto com sítio, nome, carro ou preferência diferentes, ou a mesma frase com e sem negação. Gostar de café e de chá, dois animais, ou duas pessoas diferentes, não entram. O que já passou também não.
- **Nada se corrige nem se apaga sozinho.** A pessoa corrige ou esquece. Esquecer continua a ser nível 3, com PIN. Ao guardar, o modelo recebe o par se o facto novo contradiz outro, para poder corrigir na conversa.
- **Cada conversa fica com um resumo**, escrito na mesma revisão do fim, com o mesmo máximo diário. As respostas do ASTRO entram no resumo e não na extração de factos: os factos continuam a sair só do que a pessoa disse, com citação. Sem modelo, o resumo é o que se disse, cortado. As mensagens da revisão apagam-se; o resumo fica, e sai na exportação.
- **A procura da lista de conversas lê o título, o resumo e o que se disse.** O texto vem de `sessions.search`, o mesmo índice do OpenClaw. As conversas à parte não entram. Um acesso limitado não lê os resumos.

## Alternativas

- **Um modelo a decidir as contradições:** gastava quota e podia inventar um choque.
- **Guardar o texto todo das conversas na memória do ASTRO:** o OpenClaw já o tem, e a revisão apaga as mensagens de propósito.
- **Procurar só no resumo:** uma conversa ainda sem resumo, ou um pormenor que o resumo deixou de fora, não aparecia.

## Limitações

- A deteção só vê os padrões que conhece. Duas frases com outras palavras podem contradizer-se sem aparecer.
- O resumo depende do modelo da revisão. Os testes usam um modelo falso.
- A procura devolve no máximo 25 conversas. Uma conversa arquivada só volta a ser pesquisável depois de ser aberta.
