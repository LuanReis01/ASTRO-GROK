# 5. Factos com versões e pesquisa híbrida local

**Estado:** proposto (2026-12-26)

## Contexto

O ADR 2 escolheu PostgreSQL com pgvector. Faltava decidir como se corrige, se esquece e se pesquisa em português, sem serviços pagos e dentro de cerca de 0,8 GB de memória.

## Decisão

- **Versões:** uma correção cria um facto novo e retira o anterior da pesquisa. Todas as versões partilham uma linhagem, e esquecer apaga a linhagem inteira.
- **Confiança na origem:** `user` > `assistant` > `external`. Só uma origem igual ou superior corrige um facto.
- **Escritas uma de cada vez:** com um só utilizador não há custo, e evita que uma correção escape a um pedido de esquecimento simultâneo.
- **Texto:** o PostgreSQL reduz as palavras em português. A função `memory.fold` acrescenta plurais que ele não reduz, como reuniões/reunião, e ignora acentos.
- **Significado:** modelo `multilingual-e5-base` em 8 bits (licença MIT), a correr no servidor com ONNX Runtime. Versão e checksums fixos.
- **Reordenação** (2026-12-27): o modelo `bge-reranker-v2-m3` em 8 bits (licença Apache 2.0) lê a pergunta com cada um dos 12 melhores candidatos e escolhe a ordem final. Se falhar, fica a ordem anterior. Desde 2026-12-28, só na pesquisa pedida pelo modelo. Antes de cada resposta vão os 12 candidatos sem os ordenar: ordenar demorava 0,6 a 0,8 s, e o facto certo está lá em 28 das 30 perguntas, tal como antes.
- **Sem índice aproximado:** compara todos os vetores, o que é exato.

## Medições

Feitas num contentor x86_64 com 4 CPU. A VM é ARM64 com 2 OCPU, por isso têm de ser repetidas lá.

| Medida | Resultado |
| --- | --- |
| Só texto, 30 perguntas do critério, 61 factos | 11 nos 5 primeiros, 8 em primeiro |
| Texto e significado | 27 nos 5 primeiros, 20 em primeiro (o mínimo é 27 nos 5 primeiros) |
| Com reordenação | 28 nos 5 primeiros, 23 em primeiro |
| Memória do processo sem e com reordenação | 630 MB e 1,5 GB |
| Pesquisa com reordenação, pergunta curta e mensagem de 2000 caracteres | 0,3 s e 1,5 s |
| Pesquisa com 10 000 factos, sem reordenação | 58 ms |

O modelo e os pesos foram escolhidos com outras 30 perguntas (`TUNING`), nas quais o resultado foi 28. A versão `small` do modelo gasta 410 MB, mas com os primeiros pesos ficou em 24 no critério. O EmbeddingGemma também acertou 28 em `TUNING`, só por significado, mas gastou 1,5 GB e demorou 215 ms por pergunta.

Em `TUNING`, a reordenação passou o facto certo para primeiro lugar em 27 das 30 perguntas, contra 14. Custa mais memória do que os 0,8 GB previstos, mas a VM tem 12 GB. Com 30 candidatos em vez de 12, `TUNING` subiu de 29 para 30, com o dobro do tempo. Outras hipóteses testadas: `multilingual-e5-large` sem reordenação (29, com 16 em primeiro) e o reordenador `mmarco-mMiniLMv2` (26).

## Limitações

- **O tempo na VM ainda não foi medido.** A pesquisa corre antes de cada resposta. Se for lenta demais, reduz-se o número de candidatos.
- **Ainda falham 2 das 30 perguntas.** O agente ajuda ao guardar factos com palavras mais explícitas.
- **A pesquisa devolve sempre os factos mais próximos**, mesmo que nenhum responda à pergunta.
- **Factos contraditórios com textos diferentes não eram detetados.** Desde o [ADR 70](0070-contradicoes-resumos-e-procura.md), os pares que a deteção local reconhece aparecem na página. Quem chama continua a usar `correct`.
- **Esquecer não altera cópias de segurança já feitas.**
