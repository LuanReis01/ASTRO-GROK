/** Um conjunto de ferramentas que só faz falta a alguns pedidos. */
export interface Group {
  readonly name: string;
  /** O que o modelo lê para saber que o conjunto existe. */
  readonly about: string;
  readonly tools: readonly string[];
  /** Palavras que o abrem logo, sem o modelo ter de o pedir. */
  readonly words: RegExp;
  /** Partes do AGENTS.md que só falam destas ferramentas. */
  readonly sections: readonly string[];
}

export const OPEN = "astro_tools_open";

/** Compara sem acentos nem maiúsculas, que a transcrição da voz nem sempre põe. */
const words = (...stems: string[]) => new RegExp(`(?<![a-z0-9])(?:${stems.join("|")})`);

/**
 * As ferramentas que não estão aqui vão em todos os pedidos. Uma nova começa assim, e só entra num
 * conjunto se for grande e pouco usada.
 */
export const GROUPS: readonly Group[] = [
  {
    name: "google",
    about: "compromissos no Google Calendar; procurar, ler e enviar e-mails, com anexos, e avisar quando chegar um",
    tools: ["astro_calendar_list", "astro_calendar_create", "astro_calendar_change", "astro_mail_search", "astro_mail_read", "astro_mail_send", "astro_mail_triage", "astro_mail_watch"],
    words: words(
      "e-?mails?", "imeio?s?", "imeils?", "g-?mail", "correio", "mensage", "caixa de entrada", "inbox", "respond", "respost", "remetente", "assunto",
      "envi", "mand", "escrev", "encaminh", "calend", "agend", "compromiss", "reuni", "consulta", "evento", "marc", "desmarc", "remarc", "cancel", "adi(?:a|e|ar)(?![a-z])", "convite", "convid",
      "horario", "livre", "ocupad", "disponib", "encontro", "aniversario", "viage", "voo", "reserva", "medic", "dentista",
      "(?:meu|o) dia", "(?:tenho|tem|temos|ha) (?:algo|alguma coisa|algum|alguma|o que|para|pra|hoje|amanha)",
      "que (?:e que )?(?:eu )?(?:tenho|temos)", "semana", "amanha", "segunda", "terca", "quarta", "quinta", "sexta", "sabado", "domingo",
    ),
    sections: ["Calendário e e-mail"],
  },
  {
    name: "whatsapp",
    about: "preparar uma mensagem de WhatsApp para a pessoa enviar",
    tools: ["astro_message"],
    words: words("whats", "uats", "zap(?![a-z])", "wpp", "mensage", "sms", "recado"),
    sections: ["Mensagens de WhatsApp"],
  },
  {
    name: "agenda",
    about: "ver e cancelar os lembretes e tarefas já marcados",
    tools: ["astro_agenda_list", "astro_agenda_cancel"],
    words: words(
      "lembr", "avis", "alarme", "despert", "tarefa", "agend", "marc", "desmarc", "cancel", "apag", "tir", "remov", "adi", "mud", "pendente",
      "(?:meu|o) dia", "que (?:e que )?(?:eu )?(?:tenho|temos)", "todos os dias", "toda", "resumo",
    ),
    sections: [],
  },
  {
    name: "tarefas",
    about: "a lista do que a pessoa tem para fazer; projetos, com prazo e diário; planejar algo com muitos passos",
    tools: ["astro_tasks", "astro_projects", "astro_agent_plan"],
    words: words(
      "tarefa", "lista", "projeto", "planej", "plane(?:ia|ar|ie)", "plano", "organiz", "prazo", "pendente", "pendencia", "anot", "acrescent", "adicion",
      "termin", "acabei", "conclu", "desisti", "ja (?:fiz|paguei|comprei|liguei|enviei|tratei|resolvi)", "(?:tenho|falta|preciso)(?: de| que)? (?:eu )?(?:para |pra )?(?:fazer|tratar|resolver)",
      "a fazer", "por fazer", "em que (?:ponto|pe)", "ponto da situac", "andamento", "a quantas anda",
    ),
    sections: ["Lista de tarefas", "Projetos"],
  },
  {
    name: "agentes",
    about: "pesquisar com um agente (comparar, decidir uma compra, ler um link); analisar documentos longos",
    tools: ["astro_agent_research", "astro_agent_document", "astro_agent_plan"],
    words: words(
      "agente", "pesquis", "investig", "compar", "melhor(?:es)?(?![a-z])", "compr", "recomend", "a fundo", "aprofund", "detalh", "analis", "link", "https?:", "www", "site", "pagina", "artigo",
      "documento", "pdf", "planej", "plane(?:ia|ar|ie)", "projeto", "relatorio", "estud",
    ),
    sections: ["Agentes"],
  },
  {
    // À parte dos agentes: são grandes, e uma pesquisa comum não precisa deles.
    name: "trabalhos",
    about: "trabalhos longos, até 60 minutos; discutir uma decisão com um crítico, um defensor e um juiz",
    tools: ["astro_long", "astro_agent_debate"],
    words: words(
      "agente", "investig", "a fundo", "aprofund", "detalh", "relatorio", "estud", "minuto", "meia hora", "uma hora", "ja chega", "para com isso", "trabalho", "segundo plano", "trat(?:a|e) d", "prepar", "dossie", "paus", "continu", "retom",
      "decis", "decid", "critic", "defen[sd]", "juiz", "debat", "advogado", "contra", "segunda opiniao", "vale a pena",
    ),
    sections: ["Trabalhos longos e debate"],
  },
  {
    name: "programas",
    about: "escrever, correr ou mudar um programa: contas longas, simulações, dados",
    tools: ["astro_code"],
    words: words("program", "codigo", "script", "python", "java ?script", "algoritmo", "simul", "calculadora"),
    sections: ["Programas"],
  },
  {
    name: "casa",
    about: "aparelhos de casa (luzes, tomadas, ar, cortinas, câmeras), procurar novos, rotinas da casa e do PC, como o modo trabalho, falar pela Alexa e dar-lhe ordens",
    tools: ["astro_home_list", "astro_home_set", "astro_home_sync", "astro_home_say", "astro_home_alexa", "astro_home_routine"],
    words: words(
      "luz(?:es)?(?![a-z])", "lampada", "candeeiro", "abajur", "ilumin", "acend", "acenda", "apag", "deslig", "lig(?:a|ue|ar|uem|a-)", "brilho", "escur", "clar[ao]", "alexa", "casa(?![a-z])", "sala", "quarto(?![a-z])", "cozinha",
      "music", "toc(?:a|ar|que)", "volume", "aparelho", "dispositivo", "sincroniz", "conect", "smart", "tomada", "camera", "ventila", "cortina", "persiana", "estore", "ar[ -]condicionado", "aquec", "esfri", "graus",
      "rotina", "modo(?![a-z])", "boa noite", "bom dia", "televis", "tv(?![a-z])", "anunci",
    ),
    sections: ["Casa"],
  },
  {
    name: "melhorias",
    about: "melhorias do próprio ASTRO: ver, pedir, aprovar ou recusar",
    tools: ["astro_improvements"],
    words: words("melhoria", "melhor(?:ar|ou|e)(?![a-z])", "novidade", "atualiz", "implement", "funcionalidade", "propost", "aprov", "recus", "rejeit", "evolu", "jarvis", "sugest"),
    sections: ["Melhorias do ASTRO"],
  },
  {
    name: "tela",
    about: "ver a tela do PC",
    tools: ["astro_screen_look"],
    words: words("tela", "ecra", "monitor", "olh", "ve(?:r|ja|s)?(?![a-z])", "vendo", "enxerg", "mostr", "print", "janela", "pc(?![a-z])", "computador"),
    sections: ["Tela do PC"],
  },
  {
    name: "pc",
    about: "agir no PC: abrir aplicações, sites e pastas, arrumar janelas, volume, ler, criar e guardar arquivos, criar pastas, correr tarefas, dizer que música está tocando, ler o que a pessoa copiou, e ver se o Claude Code acabou",
    tools: ["astro_pc"],
    words: words("pc(?![a-z])", "computador", "portatil", "notebook", "windows", "abr(?:e|a|ir)(?![a-z])", "fech", "aplicac", "programa", "app(?![a-z])", "site", "navegador", "chrome", "youtube", "spotify", "pasta", "arquivo", "ficheiro", "download", "transferenc", "desktop", "(?:area|ambiente) de trabalho", "bloque", "volume", "som(?![a-z])", "music", "tocando", "a tocar", "quem canta", "copi(?:ei|ado|ou)(?![a-z])", "minimiz", "maximiz", "janela", "suspend", "desfa[zc]", "lento", "lenta", "disco", "processador", "ilha(?![a-z])", "claude"),
    sections: ["Ações no PC"],
  },
  {
    name: "rede",
    about: "aparelhos na rede de casa (Wi-Fi), avisar de um novo, e se a internet do router está ligada",
    tools: ["astro_network"],
    words: words("rede(?![a-z])", "wi-?fi", "wai-?fai", "uai-?fai", "router", "roteador", "ruter", "rauter", "internet", "aparelho", "dispositivo", "intrus"),
    sections: ["Rede de casa"],
  },
  {
    name: "tempo",
    about: "previsão do tempo de qualquer cidade, e vigiar uma página ou um preço para avisar quando mudar",
    tools: ["astro_weather", "astro_watch"],
    words: words(
      "tempo", "chov", "chuv", "xov", "xuv", "previs", "clima", "graus", "temperatura", "frio", "calor", "sol(?![a-z])", "vento", "neve", "nevar", "guarda-chuva", "casaco", "mor[ao](?![a-z])",
      "vigi", "avis", "preco", "baix(?:ar|e|ou)", "quando (?:voltar|abrir|mudar)", "https?:",
    ),
    sections: ["Tempo e vigias"],
  },
  {
    name: "cambio",
    about: "cotação e conversão de moedas",
    tools: ["astro_currency"],
    words: words("cotac", "cambio", "dolar", "libra", "iene", "franco", "bitcoin", "moeda", "convert", "(?:esta|ta|vale) (?:o|um) (?:euro|real)(?![a-z])", "(?:em|para|pra) (?:reais|euros)"),
    sections: [],
  },
  {
    name: "noticias",
    about: "notícias do dia e temas que a pessoa segue",
    tools: ["astro_news"],
    words: words("notici", "manchete", "jorna", "segu(?:e|ir) o tema", "tema", "novidades? (?:sobre|d[aeo])", "acontec", "atualiz", "inform[ae]", "situac", "acompanh", "tudo o que sair"),
    sections: ["Notícias"],
  },
  {
    name: "documentos",
    about: "ler um PDF, Word, planilha ou foto que a pessoa enviou; criar ou mudar documentos",
    tools: ["astro_document_read", "astro_document_write"],
    // Quando há documentos na conversa, o contexto da mensagem fala da ferramenta, e isso já o abre.
    words: words(
      "documento", "pdf", "arquivo", "ficheiro", "foto", "imagem", "anex", "pagina",
      "planilha", "folha", "excel", "word(?![a-z])", "tabela", "carta(?![a-z])", "cartas", "curriculo", "contrato", "relatorio", "declarac", "requerimento", "minuta", "orcamento", "fatura", "recibo", "formulario", "imprim", "texto",
    ),
    sections: ["Documentos e fotos", "Documentos que você faz"],
  },
  {
    name: "notas",
    about: "as notas da pessoa no Obsidian: procurar, ler, escrever",
    tools: ["astro_notes"],
    words: words("notas?(?![a-z])", "anot", "apontament", "obsidian", "cofre", "caderno", "diario", "canvas", "quadro(?![a-z])"),
    sections: ["Notas no Obsidian"],
  },
  {
    name: "procedimentos",
    about: "guardar ou esquecer como se faz algo",
    tools: ["astro_procedure_save", "astro_procedure_forget"],
    words: words("aprend", "procedimento", "passo", "lembr", "guard", "sempre que", "quando eu (?:diss|ped|fal)", "de agora em diante", "a partir de agora", "da proxima", "rotina", "esquec", "ensin", "como se faz", "assim que"),
    sections: [],
  },
  {
    name: "esquecer",
    about: "apagar um fato da memória",
    tools: ["astro_memory_forget"],
    words: words("esquec", "apag", "remov", "elimin", "delet", "tir", "memoria", "nao (?:guard|lembr)"),
    sections: [],
  },
  {
    name: "conversas",
    about: "o que foi dito em outras conversas",
    tools: ["sessions_list", "sessions_history", "sessions_search"],
    words: words(
      "convers", "chat", "fala(?:mos|ste|do|vamos)", "disse", "diss?emos", "falei", "pedi(?![a-z])", "combin", "discut", "historico", "ontem", "anteontem",
      "outro dia", "outra vez", "da ultima", "semana passada", "mes passado", "anterior",
    ),
    sections: [],
  },
];

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const YES = /^(?:astro[, ]+)?(?:isso(?: mesmo)?|sim|quero|pode(?: ser)?|claro|ok|okay|ta(?: bom)?|esta bem|por favor|exato|certo|faz(?: isso)?|bora|vai)(?:[ ,]+(?:isso|sim|quero|por favor|pode))*[\s.!]*$/;

/** Os conjuntos de que estas mensagens da pessoa parecem precisar. Um "sim" fala do que o ASTRO acabou de perguntar. */
export function wanted(messages: readonly string[], asked = ""): Set<string> {
  const text = plain([...messages, YES.test(plain(messages.at(-1) ?? "")) ? asked : ""].join("\n"));
  return new Set(GROUPS.filter((group) => group.words.test(text)).map((group) => group.name));
}
