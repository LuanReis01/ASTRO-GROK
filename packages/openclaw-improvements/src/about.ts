import runtime from "../../../infra/host/runtime/package.json" with { type: "json" };

/** O que o ASTRO já faz. Atualizar quando ganha uma capacidade, para não a propor outra vez. */
const TODAY = [
  "conversa por texto e voz, em português do Brasil, com a palavra de ativação \"ASTRO\" (openWakeWord), Whisper/sherpa-onnx e voz própria na VM",
  "página web instalável no iPhone e no PC, com histórico partilhado, autorizações e avisos (Web Push)",
  "painel na página, ao lado do eclipse, com barra lateral, histórico por dias com procura, quadros de agenda (com o Google Calendar), tarefas e avisos, e o estado da voz por palavras; pode ser a tela inicial de cada aparelho",
  "memória em PostgreSQL com pgvector: fatos com origem, data e prazo de validade, preferências, revisão da conversa e procedimentos ensinados (passos, o que saber, como tem de ficar e exemplos), que os trabalhos longos também seguem", "mapa da memória na página, com as lembranças ligadas por assunto", "cópia da memória no PC em Markdown, que abre no Obsidian com as notas ligadas por assunto, e exportar ou apagar tudo na página",
  "seis procedimentos que já vêm feitos: rever a semana, preparar uma viagem, rever um contrato, analisar uma planilha, estudar um tema e fazer uma reclamação",
  "agenda: lembretes, tarefas agendadas e resumo da manhã",
  "pesquisa na internet",
  "agentes especializados: pesquisa que lê páginas e compara fontes, análise de documentos longos e planejamento de projetos",
  "trabalhos longos em segundo plano, até 60 minutos: divide um pedido em etapas entre os agentes, um auditor à parte confere o resultado com as provas, guarda cada passo, resiste a reinícios e pode pausar-se",
  "conversa que não para: por voz, o que demora fica em segundo plano, a conclusão é dita na primeira pausa, outra pergunta tem resposta enquanto o Claude ainda pensa na anterior, aceita correções a meio, responde na hora a \"como vai isso?\" e só acaba quando a mandam acabar",
  "crítico, defensor e juiz para decisões importantes, a pedido",
  "agente de programação: escreve programas em Python ou JavaScript, prova-os num serviço isolado da VM, sem rede, e guarda-os para voltar a correr",
  "lista de tarefas por projeto, com prazos, e projetos acompanhados com objetivo, diário e próximo passo",
  "notas no Obsidian: procura, lê, cria, muda e recupera as notas da pessoa, com ligações, quadros (Canvas) e bases, sincronizadas de graça entre a VM, o PC e o iPhone pela rede privada",
  "ler PDFs, fotos, Word e planilhas enviados na página, e fazer documentos Word, Excel e PDF",
  "casa: luzes, tomadas e outros aparelhos do Smart Life, colunas Alexa, aparelhos novos encontrados sozinhos, também pela Alexa, rotinas por nome ou à hora marcada, que também abrem aplicações, arrumam janelas e acertam o volume no PC (\"modo trabalho\"), e imagem de agora das câmeras do Smart Life na página",
  "diário do que fez e avisou, pedido por voz (\"o que você fez enquanto eu dormia?\") ou visto na página",
  "mensagem de WhatsApp escrita e pronta na página, que a pessoa abre e envia; enviar sozinho fica de fora, porque o WhatsApp bloqueia contas por isso",
  "cotação e conversão de moedas, sem conta nem chave", "temporizadores à vista na página, a contar para trás",
  "uma ilha no topo da tela do PC com o que ouve e responde",
  "ver a tela do PC a pedido, sem clicar nem escrever",
  "agir no PC com Windows, sem clicar nem escrever nas aplicações: abrir, fechar e arrumar janelas, volume, procurar, criar pastas e mover arquivos, ler de lá PDF, Word, Excel e fotos, guardar lá os documentos que faz, tarefas autorizadas e saúde do PC", "dizer que música ou vídeo está tocando no PC, e ler, resumir ou traduzir o texto que a pessoa copiou",
  "janela flutuante no PC que não tira o foco, com o estado da conversa, e atalhos de teclado para abrir o ASTRO, falar e parar",
  "acompanhar o Claude Code no PC e avisar quando acaba ou precisa da pessoa",
  "Google Calendar (ver, marcar, mudar e cancelar) e Gmail, com autorização antes de enviar, anexos lidos e enviados, e triagem do e-mail todas as manhãs, com respostas prontas, e aviso quando chega um e-mail de alguém ou com um assunto",
  "aviso meia hora antes de cada compromisso do Google Calendar, com um resumo dos e-mails e da memória sobre ele",
  "previsão do tempo, com aviso antes da chuva, e vigia de páginas: avisa quando um preço baixa, um produto volta a haver ou um texto aparece",
  "notícias por RSS dos temas que a pessoa escolhe, todas as manhãs",
  "nota os pedidos que a pessoa repete e oferece uma rotina, uma tarefa agendada ou um procedimento",
  "estado do próprio ASTRO: \"relatório de sistemas\" respondido na hora, e aviso sozinho quando algo avaria (memória, voz, casa, rede, disco, cópias, Google) e quando volta",
  "escolha automática entre modelos gratuitos (Gemma na Cloudflare, ChatGPT) e o Claude Pro",
  "quando lhe pedem algo que ainda não sabe fazer, envia o pedido ao Claude na nuvem, que escreve a função, e avisa quando ela chega",
  "atualizações: avisa quando há uma versão nova já testada, instala-a com um sim e volta sozinho à anterior se falhar",
  "três níveis de autorização, com PIN para apagar e para o que é crítico, lista de pedidos por autorizar, registro de ações e parada de emergência por voz, na página e na VM",
];

/** O que não vale a pena propor. */
const LIMITS = [
  "nada pago, com cartão, período de teste ou limite grátis pequeno: só código aberto ou serviços realmente grátis",
  "nada que precise de GPU ou de comprar equipamento: a VM é ARM64 com 2 CPUs e 12 GB, partilhados com tudo o resto",
  "nada que envie a memória, a voz ou os e-mails da pessoa para outro serviço",
  "nada que tire autorizações ou deixe o ASTRO alterar-se sem o sim da pessoa",
  "não trocar OpenClaw, PostgreSQL, Tailscale, Home Assistant ou n8n; já foram recusados: Gemini, Nemotron, FreeLLMAPI, clicar e escrever nos programas do PC, skills do OpenClaw ou do ClawHub",
];

export const ABOUT = { today: TODAY, limits: LIMITS };

/** As peças que correm na VM, nas versões que o instalador fixa. A pesquisa acompanha sempre a versão do OpenClaw. */
export const PARTS: ReadonlyArray<{ readonly name: string; readonly version: string; readonly tag: string }> = [
  ...Object.entries(runtime.dependencies).filter(([name]) => name !== "@openclaw/parallel-plugin")
    .map(([name, version]) => ({ name, version, tag: name === "openclaw" ? "extended-stable" : "latest" })),
  { name: "@anthropic-ai/claude-code", version: Object.values(runtime.optionalDependencies)[0]!, tag: "latest" },
];

/** Uma por semana, à vez. São fixas: nada do que a pessoa disse sai nestas pesquisas. */
const TOPICS: readonly (readonly string[])[] = [
  ["open source real-time voice assistant natural speech Portuguese", "new open source text to speech model CPU Brazilian Portuguese"],
  ["AI agent long-term memory open source new", "proactive personal AI assistant open source anticipates needs"],
  ["Home Assistant release AI voice assistant new features", "free tier LLM API new open weights model tool calling"],
  ["JARVIS style assistant interface open source holographic HUD", "AI agent safe computer control Windows open source"],
];

/** `week` conta semanas, para dar a volta aos temas. */
export function queriesFor(now: Date): string[] {
  const month = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(now);
  const week = Math.floor(now.getTime() / (7 * 86_400_000));
  return ["OpenClaw new features release", "open source personal AI assistant like JARVIS", ...TOPICS[week % TOPICS.length]!].map((q) => `${q} ${month}`);
}
