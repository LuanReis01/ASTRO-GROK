# ASTRO

Assistente pessoal persistente, com um cérebro central na cloud e vários pontos de acesso. O OpenClaw é usado como infraestrutura, sem fork. A identidade, a memória e as regras de autorização pertencem ao ASTRO.

## Estado

O ASTRO está a funcionar numa VM da Oracle, com as contas reais, no PC e no iPhone: conversa por voz e por texto, memória, agenda, e-mail, casa, documentos, ações no PC, agentes e trabalhos longos. Falta passar para um servidor gratuito permanente ([guia](docs/guias/operar.md#mudar-para-outra-vm)).

Para começar: [arquitetura](docs/arquitetura.md) e [que dados vão para que serviço](docs/dados.md).

| Pasta | Conteúdo |
| --- | --- |
| `packages/policy` | Níveis de autorização, travão de emergência e registo |
| `packages/memory` | [Memória](packages/memory/README.md): factos, correção, esquecimento e pesquisa |
| `packages/openclaw-plugin` | Liga a política ao OpenClaw |
| `packages/openclaw-memory` | Liga a memória ao OpenClaw ([decisões](docs/adr/0007-memoria-no-openclaw.md)), revisão no fim da conversa ([decisões](docs/adr/0015-rever-a-conversa.md)) e procedimentos ([decisões](docs/adr/0052-skills.md)), com [seis que já vêm feitos](docs/adr/0056-procedimentos-de-origem.md) |
| `packages/openclaw-google` | Google Calendar e Gmail ([decisões](docs/adr/0021-google.md)), [triagem do e-mail](docs/adr/0034-triagem-do-email.md) e [aviso antes dos compromissos](docs/adr/0031-preparar-compromissos.md) |
| `packages/openclaw-home` | Aparelhos do Smart Life e Alexa, através do Home Assistant ([decisões](docs/adr/0022-casa.md)), e a [imagem de agora das câmaras](docs/adr/0055-cameras.md) |
| `packages/openclaw-agents` | Agentes de pesquisa, de documentos, de tarefas e de programação ([a oficina](docs/adr/0047-oficina.md)), a lista de tarefas ([decisões](docs/adr/0025-agentes.md)), os projetos ([decisões](docs/adr/0046-projetos.md)) e pesquisas e trabalhos longos em segundo plano ([decisões](docs/adr/0050-trabalhos-longos.md)), conferidos por um [auditor à parte](docs/adr/0051-auditor.md) |
| `packages/openclaw-agenda` | Lembretes, tarefas agendadas e resumo da manhã ([decisões](docs/adr/0012-agenda.md)), avisos no telemóvel e no PC ([decisões](docs/adr/0013-avisos.md)) e "desfaz isso" ([decisões](docs/adr/0035-desfazer.md)) |
| `packages/openclaw-screen` | "Olha para o meu ecrã": vê o ecrã do PC quando se pede ([decisões](docs/adr/0014-ecra-do-pc.md)) |
| `packages/openclaw-pc` | Ações autorizadas no PC: ficheiros, aplicações, tarefas ([decisões](docs/adr/0027-agir-no-pc.md)), porque está lento ([decisões](docs/adr/0036-saude-do-pc.md)), e os aparelhos da rede de casa ([decisões](docs/adr/0043-rede-de-casa.md)) |
| `packages/openclaw-documents` | Lê os PDFs, as fotos, os Word e as planilhas enviados na página ([decisões](docs/adr/0023-documentos-e-fotos.md)) e faz documentos Word, Excel e PDF ([decisões](docs/adr/0039-fazer-documentos.md)) |
| `packages/openclaw-improvements` | Procura novidades e propõe melhorias ao próprio ASTRO ([decisões](docs/adr/0024-autodesenvolvimento.md)) e pede ao Claude o que ainda não sabe fazer ([decisões](docs/adr/0053-autodidata.md)) |
| `packages/openclaw-notes` | O cofre de notas que a pessoa abre no Obsidian do PC e do telemóvel, e que o ASTRO lê e escreve ([decisões](docs/adr/0067-cofre-do-obsidian.md)). Na página, vê-se em gráfico e nota ([decisões](docs/adr/0070-cofre-na-pagina.md)) |
| `packages/openclaw-watch` | Previsão do tempo com avisos, páginas vigiadas até o preço baixar ou algo aparecer ([decisões](docs/adr/0029-tempo-e-vigias.md)) e [notícias dos temas escolhidos](docs/adr/0033-noticias.md). Também diz como está o próprio ASTRO, e avisa quando algo avaria ([decisões](docs/adr/0037-estado-do-astro.md)), o que fez hoje ([decisões](docs/adr/0058-diario.md)), e onde a pessoa está ([decisões](docs/adr/0048-onde-a-pessoa-esta.md)) |
| `packages/openclaw-web` | Página do ASTRO: conversas, histórico e autorizações ([decisões](docs/adr/0009-interface-web.md)), e [memória, tarefas, dispositivos e estado](docs/adr/0044-vistas-na-pagina.md). O [cofre](docs/adr/0070-cofre-na-pagina.md) vê-se em gráfico, com as notas e as memórias ligadas, e abre o texto. [Identidade visual](docs/adr/0020-identidade-visual.md) |
| `packages/openclaw-models` | Escolhe o modelo de IA para cada pedido ([decisões](docs/adr/0010-modelos-de-ia.md)) e vigia quanto do Claude Pro está usado ([decisões](docs/adr/0049-gasto-do-pro.md)) |
| `packages/voice` | [Voz](packages/voice/README.md): do áudio para o texto e do texto para o áudio, em português do Brasil |
| `packages/wake-word` | [Treino](packages/wake-word/README.md) do modelo que reconhece a palavra "ASTRO" ([decisões](docs/adr/0011-palavra-astro.md)) |
| `agents/astro` | Identidade: quem o ASTRO é, como fala e como trabalha |
| `agents/pesquisa`, `agents/documentos`, `agents/tarefas`, `agents/programacao`, `agents/coordenacao`, `agents/auditor` | Instruções dos agentes especializados |
| `infra/openclaw` | Configuração-base, sem segredos |
| `infra/oci` | Guia para criar a VM |
| `infra/windows` | [Deixar o PC à escuta](infra/windows/ouvir-sempre.md) da palavra "ASTRO" e [deixar o ASTRO agir no PC](infra/windows/pc/agir-no-pc.md) |
| `infra/host` | Instalador da VM, serviço, cópias de segurança e monitorização |
| `docs/guias` | [Instalar na VM](docs/guias/instalar-na-vm.md) e [usar no dia a dia](docs/guias/operar.md) |
| `tests/integration` | Testes com um Gateway real |
| `docs/adr` | Decisões de arquitetura |

## Desenvolver

Requer Node 24.22.1 ou superior (linha 24) e pnpm 10.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:integration:web   # abre a página no Chrome; com ASTRO_WEBKIT=1, também no motor do Safari
pnpm check:secrets
pnpm test:host          # instala tudo num contentor Ubuntu; precisa de Docker
scripts/empacotar.sh    # cria dist/astro-instalador.tar.gz, para copiar para a VM
```

Os testes da voz com um Gateway real correm com `pnpm test:integration:voice` e precisam dos modelos: ver [packages/voice](packages/voice/README.md).

Os testes da memória, incluindo `pnpm test:integration:memory`, precisam de PostgreSQL: ver [packages/memory](packages/memory/README.md).

Os testes da casa, `pnpm test:integration:home`, precisam de Docker e descarregam o Home Assistant. `TESTE_CASA=1 pnpm test:host` junta-a ao teste da instalação. Não correm no GitHub, para poupar minutos: corre os dois ao mudar a versão dele ou `infra/host/casa.sh`.

## Níveis de autorização

| Nível | Comportamento |
| --- | --- |
| 1 | Executa e regista |
| 2 | Pede aprovação para uma única execução |
| 3 | Pede também o PIN, digitado na página |
| Não classificado | Recusado |

A classificação está em `packages/policy/src/rules.ts`. A configuração-base só abre ferramentas de nível 1.

**Travão de emergência:** na VM, `sudo astro travar` para o ASTRO e `sudo astro soltar` volta a ligá-lo. Por baixo, criar o ficheiro `brake` na pasta de dados da política (`/var/lib/astro/policy`) bloqueia novas chamadas de ferramentas, sem reiniciar. Apagar o ficheiro solta o travão. Não interrompe uma ferramenta que já esteja a correr; para isso, é preciso parar o serviço.
