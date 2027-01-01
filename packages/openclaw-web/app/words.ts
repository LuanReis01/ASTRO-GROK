/** Textos que dependem do estado. O ASTRO fala português do Brasil. */

export const FAILURES: Readonly<Record<string, string>> = {
  timeout: "O modelo de IA demorou demais para responder.",
  rate_limit: "Este modelo de IA chegou ao limite de uso. Tente mais tarde ou escreva “use o gratuito” para eu responder com outro.",
  context_length: "Esta conversa ficou longa demais para o modelo. Comece uma nova.",
  refusal: "O modelo de IA se recusou a responder.",
};
export const FAILURE = "Não consegui terminar a resposta.";

/** O que cada autorização faz, em palavras simples. O pedido completo aparece sempre por baixo. */
const APPROVALS: Readonly<Record<string, string>> = {
  astro_memory_forget: "Apagar isto da memória, de vez?",
  astro_memory_save: "Guardar isto como dito por você?",
  astro_memory_correct: "Corrigir isto como dito por você?",
  astro_procedure_save: "Aprender a fazer assim daqui em diante?",
  astro_procedure_forget: "Esquecer este procedimento, de vez?",
  astro_agenda_create: "Marcar isto na agenda?",
  astro_agenda_cancel: "Cancelar isto na agenda?",
  astro_undo: "Desfazer isto?",
  astro_agent_plan: "Planejar isto na sua lista de tarefas?",
  astro_tasks: "Mudar a sua lista de tarefas?",
  astro_projects: "Mudar este projeto?",
  astro_notes: "Mudar as suas notas?",
  astro_screen_look: "Olhar para a tela do PC?",
  astro_calendar_create: "Criar isto no Google Calendar?",
  astro_calendar_change: "Mudar este compromisso no Google Calendar?",
  astro_home_set: "Mexer neste aparelho de casa?",
  astro_home_routine: "Mexer nesta rotina da casa?",
  astro_mail_send: "Enviar este e-mail em seu nome?",
  astro_mail_watch: "Parar de avisar destes e-mails?",
  astro_watch: "Mexer nas páginas que eu vigio?",
  astro_pc: "Fazer isto no seu PC?",
  astro_network: "Parar de avisar de aparelhos novos na rede?",
  astro_home_alexa: "Mandar isto na Alexa?",
  astro_news: "Mudar as notícias que eu sigo?",
  astro_improvements: "Avançar com isto no ASTRO?",
};
/** Quando a mesma ferramenta faz coisas muito diferentes, a pergunta tem de dizer qual. */
const BY_ACTION: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  astro_notes: { create: "Criar esta nota?", append: "Acrescentar isto à nota?", edit: "Mudar esta nota?", move: "Mudar o nome desta nota?", remove: "Apagar esta nota?", restore: "Recuperar esta nota?" },
  astro_pc: { mkdir: "Criar esta pasta no PC?", write: "Criar este arquivo no PC?", save: "Guardar isto no PC?", move: "Mover isto no PC?" },
  astro_improvements: { approve: "Aprovar esta melhoria do ASTRO, para o Claude construir?", install: "Instalar esta atualização do ASTRO?" },
};

/** A pergunta de uma autorização. Nada, se a ferramenta não for conhecida. */
export function titleOf(toolName: string | null | undefined, description: string): string | undefined {
  if (!toolName || !Object.hasOwn(APPROVALS, toolName)) return undefined;
  try {
    const { action } = JSON.parse(description) as { action?: unknown };
    const own = BY_ACTION[toolName];
    if (own && typeof action === "string" && Object.hasOwn(own, action)) return own[action];
  } catch {
    // Cortado: fica a pergunta geral.
  }
  return APPROVALS[toolName];
}

/** Porque é que o plugin da política não aceitou (packages/openclaw-plugin/src/methods.ts). */
export interface Refusal { readonly reason: string; readonly left?: number; readonly minutes?: number; readonly message?: string }

export function refusal({ reason, left, minutes, message }: Refusal): string {
  switch (reason) {
    case "missing": return "Ainda não há um PIN. Crie um primeiro.";
    case "weak": return "Escolha 6 números menos óbvios. Sequências e repetições, como 123456 ou 111111, não servem.";
    case "wrong": return left === 1 ? "PIN errado. Resta 1 tentativa." : `PIN errado. Restam ${left} tentativas.`;
    case "locked": return `Tentativas demais. Espere ${minutes} min e tente de novo.`;
    case "gone": return "Este pedido já não está à espera.";
    case "stopped": return "O ASTRO está parado. Volte a ligá-lo primeiro.";
    case "vm": return "O ASTRO foi travado na VM. Para soltar, use lá: sudo astro soltar";
    case "failed": return `Foi autorizado, mas não deu certo: ${message}`;
    default: return "Não deu certo. Tente de novo.";
  }
}

const DAY = 86_400_000;
const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

export function when(time: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  if (days <= 0) return new Date(time).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "ontem";
  return new Date(time).toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
}

const CUT = / \[CORTADO: [^\]]*\]$/;
export const isCut = (description: string): boolean => CUT.test(description);
/** O texto inteiro tem de começar pelo que o pedido já mostrava. */
export const continues = (description: string, full: string): boolean => full.startsWith(description.replace(CUT, ""));

const NAMES: Readonly<Record<string, string>> = {
  content: "conteúdo", origin: "origem", kind: "tipo", name: "nome", use_when: "quando usar", steps: "passos",
  date: "data", time: "hora", in_minutes: "daqui a (minutos)", repeat: "repete", days: "dias",
  task: "pedido", tasks: "tarefas",
  to: "para", cc: "cópia", subject: "assunto", body: "texto", reply_to: "responde ao e-mail", attachments: "anexos",
  title: "título", duration_minutes: "duração (minutos)", location: "local", notes: "notas",
  device: "aparelho", on: "ligar", level: "nível (%)", color: "cor", kelvin: "tom do branco", temperature: "temperatura", mode: "modo",
  do: "fazer", alexa: "Alexa", text: "texto",
  label: "o quê", url: "endereço", wanted: "avisar quando", price: "abaixo de", phrase: "texto",
  path: "caminho", document: "documento", target: "alvo",
  event: "compromisso", when: "marcado para", new_title: "novo título",
  old_text: "sai", new_text: "entra", new_name: "novo nome", version: "versão",
  goal: "objetivo", due: "prazo", note: "nota", status: "estado",
  action: "ação", number: "número", adjustments: "ajustes pedidos",
};

const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === "string");

const VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "dias": { mon: "segunda", tue: "terça", wed: "quarta", thu: "quinta", fri: "sexta", sat: "sábado", sun: "domingo" },
  "ação": { save: "guardar", delete: "apagar", run: "correr", approve: "aprovar", install: "instalar", follow: "seguir", unfollow: "deixar de seguir", add: "juntar", remove: "parar", update: "mudar", cancel: "cancelar", write: "criar um arquivo", create: "criar", append: "acrescentar", edit: "mudar um trecho", restore: "recuperar", move: "mover ou renomear", suspend: "suspender o PC", restart: "reiniciar o PC", shutdown: "desligar o PC", recycle: "mandar para a Lixeira" },
  "estado": { active: "a decorrer", paused: "em pausa", done: "acabado", dropped: "deixado de lado" },
  "avisar quando": { price_below: "o preço baixar", in_stock: "houver em estoque", text_appears: "o texto aparecer" },
};

const PLACES: Readonly<Record<string, string>> = {
  minimize: "minimizar", maximize: "maximizar", restore: "repor", left: "pôr à esquerda", right: "pôr à direita", front: "trazer para a frente", monitor: "passar para o outro monitor",
};
const MEDIA: Readonly<Record<string, string>> = { play_pause: "tocar ou pausar a música", next: "passar à música seguinte", previous: "voltar à música anterior" };

/** Um passo no PC. Nada, se tiver alguma coisa que não se reconheça: a pessoa tem de ver tudo o que autoriza. */
function pcStep({ do: _, action, target, place, monitor, volume, media, ...rest }: Record<string, unknown>): string | undefined {
  if (Object.keys(rest).length || (target !== undefined && typeof target !== "string")) return undefined;
  const only = (...given: unknown[]) => given.every((one) => one === undefined);
  const on = "no PC: ";
  if (action === "open" && target && only(place, monitor, volume, media)) return `${on}abrir ${target}`;
  if (action === "close" && target && only(place, monitor, volume, media)) return `${on}fechar ${target}`;
  if (action === "lock" && only(target, place, monitor, volume, media)) return `${on}bloquear`;
  if (action === "app_volume" && target && typeof volume === "number" && only(place, monitor, media)) return `${on}volume de ${target} a ${volume}%`;
  if (action === "window" && target && typeof place === "string" && Object.hasOwn(PLACES, place) && only(volume, media)) {
    return `${on}${typeof monitor === "number" ? `passar para o monitor ${monitor}` : monitor === undefined ? PLACES[place] : JSON.stringify(monitor)} (${target})`;
  }
  if (action === "sound" && only(target, place, monitor)) {
    const parts = [...(typeof volume === "number" ? [`volume a ${volume}%`] : []), ...(typeof media === "string" && Object.hasOwn(MEDIA, media) ? [MEDIA[media]] : [])];
    if (parts.length === [volume, media].filter((one) => one !== undefined).length && parts.length) return on + parts.join(" e ");
  }
  return undefined;
}

/** Um passo de uma rotina da casa. O que não se reconhecer mostra-se tal como veio. */
export function step(value: unknown): string {
  const { do: kind, device, text, alexa, on, ...rest } = value as Record<string, unknown>;
  const more = Object.entries(rest).map(([name, one]) => `, ${NAMES[name] ?? name}: ${typeof one === "string" ? one : JSON.stringify(one)}`).join("");
  if (kind === "pc") return pcStep(value as Record<string, unknown>) ?? JSON.stringify(value);
  const where = alexa === undefined ? "" : ` (${String(alexa)})`;
  if (kind === "device" && typeof on === "boolean" && text === undefined && alexa === undefined) return `${on ? "ligar" : "desligar"} ${String(device ?? "a luz")}${more}`;
  if (typeof text === "string" && device === undefined && on === undefined && !more) {
    if (kind === "say") return `dizer na Alexa${where}: “${text}”`;
    if (kind === "alexa") return `mandar na Alexa${where}: “${text}”`;
    if (kind === "alexa_routine" && !where) return `correr a rotina da Alexa “${text}”`;
  }
  return JSON.stringify(value);
}

function valueOf(name: string, value: unknown): string {
  const words = VALUES[name] ?? {};
  if (typeof value === "string") return words[value] ?? value;
  if (isTexts(value)) return value.map((one) => words[one] ?? one).join(", ");
  if (Array.isArray(value) && value.every((one) => typeof one === "object" && one !== null && "do" in one)) return value.map((one, i) => `${i + 1}. ${step(one)}`).join("\n");
  return JSON.stringify(value);
}

/** O pedido vem em JSON. Se não se conseguir ler, por estar cortado, mostra-se tal como veio. */
export function details(description: string): ReadonlyArray<readonly [name: string, value: string]> {
  try {
    const parsed: unknown = JSON.parse(description);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return Object.entries(parsed).map(([name, value]) => [NAMES[name] ?? name, valueOf(NAMES[name] ?? name, value)]);
    }
  } catch {
    // Mostra-se o texto original.
  }
  return [["", description]];
}
