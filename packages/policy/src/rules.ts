import type { Agent } from "./agents.ts";
import type { Level } from "./decide.ts";

/** Um nível para a ferramenta toda, ou um por valor do parâmetro `action`. `only` reserva-a a um agente. */
export type ToolRule = Level | { readonly actions: Readonly<Record<string, Level>>; /** A ação de quem não diz nenhuma. Sem isto, recusa-se. */ readonly omitted?: string } | { readonly only: Agent; readonly level: Level };
export type Rules = Readonly<Record<string, ToolRule>>;

/**
 * Classificação das ferramentas. O que não está aqui é recusado.
 *
 * `browser` fica de fora de propósito: um URL escolhido pelo modelo pode levar
 * dados da memória para fora. `web_fetch` também, porque abre qualquer endereço. As páginas
 * leem-se com `astro_web_read`, só do agente de pesquisa, que não vê a memória nem escreve
 * endereços seus.
 */
export const RULES: Rules = {
  web_search: 1,
  astro_web_read: { only: "pesquisa", level: 1 },
  memory_search: 1,
  memory_get: 1,
  session_status: 1,
  sessions_list: 1,
  sessions_history: 1,
  sessions_search: 1,
  // Só mostra ao modelo ferramentas que esta lista já classifica uma a uma.
  astro_tools_open: 1,
  get_goal: 1,
  create_goal: 1,
  update_goal: 1,
  progress_card: 1,
  ask_user: 1,

  // O plugin de memória pede ainda aprovação para guardar em nome do utilizador
  // numa conversa que já leu conteúdo externo.
  astro_memory_search: 1,
  astro_memory_save: 1,
  astro_memory_correct: 1,
  // Apagar é definitivo, por isso pede o PIN.
  astro_memory_forget: 3,

  // Um procedimento muda o que o ASTRO faz daí em diante: depois de conteúdo externo, o plugin pede aprovação.
  astro_procedure_read: 1,
  astro_procedure_save: 1,
  astro_procedure_forget: 3,

  // O plugin da agenda pede aprovação para marcar ou cancelar numa conversa que já leu conteúdo externo.
  astro_agenda_create: 1,
  astro_agenda_list: 1,
  astro_agenda_cancel: 1,

  // Só repõe o que o ASTRO mudou na última hora. O plugin da agenda pede aprovação depois de conteúdo externo.
  astro_undo: 1,

  // O plugin do ecrã pede aprovação se a mensagem da pessoa não pedir para olhar.
  astro_screen_look: 1,

  // Lê só o que a pessoa enviou nesta conversa. Conta como conteúdo externo.
  astro_document_read: 1,
  // Um ficheiro novo dentro do ASTRO, que só a pessoa vê. Cada mudança guarda a versão anterior.
  astro_document_write: 1,
  // O plugin do Google pede aprovação para criar um evento numa conversa que já leu conteúdo externo.
  astro_calendar_list: 1,
  astro_calendar_create: 1,
  // Um engano no compromisso custa uma consulta. Dá para desfazer, por isso não pede o PIN.
  astro_calendar_change: { actions: { update: 2, cancel: 2 } },
  astro_mail_search: 1,
  astro_mail_read: 1,
  astro_mail_send: 2,
  astro_mail_triage: 1,
  // Só procura no Gmail da pessoa e avisa-a a ela. Parar um aviso pergunta, se a conversa já leu conteúdo externo.
  astro_mail_watch: { actions: { list: 1, add: 1, remove: 1 } },
  // Uma lâmpada desfaz-se logo e uma frase em casa é só som. Para uma tomada ou uma rotina, o plugin da casa pergunta
  // quando a conversa já leu conteúdo externo.
  // Sincronizar só procura, e uma conta nova liga-a a própria pessoa. Uma ordem livre à Alexa pode comprar ou telefonar.
  astro_home_list: 1,
  astro_home_set: 1,
  astro_home_sync: 1,
  astro_home_say: 1,
  // Não é uma ferramenta do modelo: é o botão da página que mostra uma câmera ao dono. Aqui para ficar no registo e parar com o travão.
  astro_home_camera: 1,
  astro_home_alexa: 2,
  // Autoriza-se uma rotina ao guardá-la, com todos os passos à vista. Depois corre sem perguntar.
  astro_home_routine: { actions: { list: 1, run: 1, save: 2, delete: 2 } },
  // Pedir trabalho a um agente. O plugin dos agentes pede aprovação para planear depois de conteúdo externo.
  astro_agent_research: 1,
  // Corre em segundo plano, com um limite de tempo. Os agentes são os mesmos e não podem mais nada.
  astro_long: { actions: { start: 1, list: 1, read: 1, note: 1, pause: 1, resume: 1, finish: 1, stop: 1 } },
  astro_agent_document: 1,
  astro_agent_debate: 1,
  astro_agent_plan: 1,
  astro_document_pages: { only: "documentos", level: 1 },
  // Os programas correm num serviço à parte, sem rede, sem o disco da VM e sem as contas: não mudam nada fora dele.
  astro_code: { actions: { write: 1, run: 1, read: 1, list: 1 } },
  astro_code_run: { only: "programacao", level: 1 },

  // Não envia: deixa o texto na página, e é a pessoa que o envia no WhatsApp.
  astro_message: 1,

  // Só sai a cidade. O plugin da vigia pede aprovação para uma página que a pessoa não escreveu, ou depois de conteúdo externo.
  astro_weather: 1,
  // Só saem os códigos das duas moedas.
  astro_currency: 1,
  astro_watch: { actions: { list: 1, add: 1, remove: 1 } },
  astro_news: { actions: { list: 1, read: 1, follow: 1, unfollow: 1 }, omitted: "read" },

  // Nada se apaga: uma tarefa posta de parte continua guardada.
  astro_tasks: { actions: { list: 1, add: 1, update: 1 } },

  // As notas da pessoa, no Obsidian dela. Nada sai dali e cada mudança guarda a versão anterior. O plugin das notas pergunta antes de
  // mudar, se a conversa já leu conteúdo externo.
  astro_notes: { actions: { search: 1, read: 1, history: 1, create: 1, append: 1, edit: 1, move: 1, restore: 1, remove: 2 } },

  astro_projects: { actions: { list: 1, read: 1, save: 1, note: 1 } },

  // Aprovar uma melhoria é o que autoriza construí-la, por isso é sempre a pessoa a confirmar. O que ela pede por palavras suas
  // (suggest) segue sem cartão, como ela quis: o plugin confirma que foi ela, e o que se constrói é só uma proposta de código.
  astro_improvements: { actions: { list: 1, search: 1, suggest: 1, reject: 1, approve: 2, install: 2 } },

  // O agente do Windows só conhece estas ações, e a lista do que pode abrir está no PC. Fechar é como carregar no X.
  astro_pc: {
    actions: {
      status: 1, health: 1, list: 1, read: 1, open: 1, close: 1, sound: 1, playing: 1, clipboard: 1, app_volume: 1, window: 1, lock: 1, island: 1, claude: 1,
      write: 2, mkdir: 2, save: 2, move: 2, run: 2, suspend: 2, restart: 2, shutdown: 2,
      recycle: 3,
    },
  },

  // Só vê quem está na rede de casa. O plugin do PC pergunta antes de calar os avisos, se a conversa já leu conteúdo externo.
  astro_network: { actions: { list: 1, name: 1, alerts: 1 } },

  message: { actions: { send: 2, reply: 2, delete: 3 } },
};
