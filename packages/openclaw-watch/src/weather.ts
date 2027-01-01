/** Previsão do tempo da Open-Meteo: gratuita para uso pessoal, sem conta nem chave. Dados CC BY 4.0. */
export interface Place {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly zone: string;
}
interface Hour { readonly start: number; readonly temperature: number; readonly chance: number; readonly rain: number; readonly code: number }
interface Day { readonly start: number; readonly min: number; readonly max: number; readonly chance: number; readonly rain: number; readonly gusts: number; readonly code: number }
export interface Forecast {
  readonly place: Place;
  readonly readAt: number;
  readonly now: { readonly temperature: number; readonly feels: number; readonly wind: number; readonly code: number };
  readonly hours: readonly Hour[];
  readonly days: readonly Day[];
}

/** Lê um endereço e devolve o texto. */
export type Get = (url: string, signal?: AbortSignal) => Promise<string>;

const HOUR = 3_600_000;
export const LONGEST_FORECAST = 7;

export const placeUrl = (name: string) =>
  `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: "5", language: "pt", format: "json" })}`;
export const forecastUrl = ({ latitude, longitude }: Pick<Place, "latitude" | "longitude">) =>
  `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
    latitude: String(latitude), longitude: String(longitude),
    current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
    hourly: "temperature_2m,precipitation_probability,precipitation,weather_code",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_gusts_10m_max",
    timezone: "auto", timeformat: "unixtime", forecast_days: String(LONGEST_FORECAST),
  })}`;

/** Procura uma cidade. "Lisboa, Portugal" também serve: o que vem depois da vírgula escolhe entre nomes iguais. */
export async function findPlace(get: Get, wanted: string, signal?: AbortSignal): Promise<Place | undefined> {
  const [name = "", ...rest] = wanted.split(",").map((part) => part.trim());
  if (name.length < 2) return undefined;
  const { results = [] } = JSON.parse(await get(placeUrl(name), signal)) as {
    results?: Array<{ name: string; latitude: number; longitude: number; timezone: string; admin1?: string; country?: string }>;
  };
  const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const fits = results.filter((one) => rest.every((part) => plain(`${one.admin1 ?? ""} ${one.country ?? ""}`).includes(plain(part))));
  const found = fits[0];
  if (!found) return undefined;
  return {
    name: [found.name, found.admin1 === found.name ? undefined : found.admin1, found.country].filter(Boolean).join(", "),
    latitude: found.latitude, longitude: found.longitude, zone: found.timezone,
  };
}

type Block = Record<string, unknown>;
/** Um campo em falta ou trocado é um erro, e não um zero: "0% de chuva" inventado seria pior do que não saber. */
function number(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`a previsão veio sem ${name}`);
  return value;
}
/** Os últimos dias podem vir incompletos: ficam de fora. */
function rows<T>(block: Block, read: (field: (name: string) => number) => T): T[] {
  const times = block["time"];
  if (!Array.isArray(times)) throw new Error("a previsão veio sem horas");
  return times.flatMap((_, i) => {
    try {
      return [read((name) => number((block[name] as unknown[] | undefined)?.[i], name))];
    } catch {
      return [];
    }
  });
}

export async function readForecast(get: Get, place: Place, now = Date.now(), signal?: AbortSignal): Promise<Forecast> {
  const { current, hourly, daily } = JSON.parse(await get(forecastUrl(place), signal)) as { current?: Block; hourly?: Block; daily?: Block };
  if (!current || !hourly || !daily) throw new Error("a previsão veio incompleta");
  const forecast: Forecast = {
    place, readAt: now,
    now: {
      temperature: number(current["temperature_2m"], "temperatura"), feels: number(current["apparent_temperature"], "sensação"),
      wind: number(current["wind_speed_10m"], "vento"), code: number(current["weather_code"], "estado do tempo"),
    },
    // A chuva de cada hora é a soma da hora anterior: a das 15h caiu entre as 14h e as 15h.
    hours: rows(hourly, (of) => ({
      start: of("time") * 1000 - HOUR, temperature: of("temperature_2m"),
      chance: of("precipitation_probability"), rain: of("precipitation"), code: of("weather_code"),
    })),
    days: rows(daily, (of) => ({
      start: of("time") * 1000, min: of("temperature_2m_min"), max: of("temperature_2m_max"),
      chance: of("precipitation_probability_max"), rain: of("precipitation_sum"), gusts: of("wind_gusts_10m_max"), code: of("weather_code"),
    })),
  };
  if (forecast.days.length === 0 || forecast.hours.length === 0) throw new Error("a previsão veio incompleta");
  return forecast;
}

/** Códigos da Organização Meteorológica Mundial. */
export function sky(code: number): string {
  if (code === 0) return "céu limpo";
  if (code <= 2) return "sol com algumas nuvens";
  if (code === 3) return "nublado";
  if (code === 45 || code === 48) return "nevoeiro";
  if (code >= 95) return "trovoada";
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return "neve";
  if (code === 56 || code === 57 || code === 66 || code === 67) return "chuva gelada";
  if (code >= 51 && code <= 55) return "garoa";
  if (code === 65 || code === 82) return "chuva forte";
  if (code >= 61 && code <= 82) return "chuva";
  return "tempo incerto";
}

export const wet = ({ chance, rain }: Hour) => chance >= 50 && rain >= 0.2;
const hourIn = (time: number, zone: string) =>
  `${Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(time))}h`;
export const dayIn = (time: number, zone: string) => new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone: zone }).format(time);

/** "das 15h às 18h", no que falta desse dia. */
export function wetTimes({ hours, place: { zone } }: Forecast, day: string, now: number): string[] {
  const spans: Array<{ from: number; to: number }> = [];
  for (const hour of hours) {
    if (!wet(hour) || hour.start + HOUR <= now || dayIn(hour.start, zone) !== day) continue;
    const last = spans.at(-1);
    if (last?.to === hour.start) last.to += HOUR;
    else spans.push({ from: hour.start, to: hour.start + HOUR });
  }
  return spans.map(({ from, to }) => `das ${hourIn(from, zone)} às ${hourIn(to, zone)}`);
}

/** O que a página mostra no widget e no cartão. Sem o texto longo que vai para o modelo. */
export function pageWeather(forecast: Forecast, now = Date.now()): {
  readonly place: string;
  readonly now: { readonly temperature: number; readonly feels: number; readonly wind: number; readonly sky: string };
  readonly today: { readonly min: number; readonly max: number; readonly chance: number; readonly sky: string } | null;
  readonly readAt: number;
} {
  const today = forecast.days.find(({ start }) => dayIn(start, forecast.place.zone) === dayIn(now, forecast.place.zone));
  const round = Math.round;
  return {
    place: forecast.place.name.split(",")[0]!,
    now: { temperature: round(forecast.now.temperature), feels: round(forecast.now.feels), wind: round(forecast.now.wind), sky: sky(forecast.now.code) },
    today: today ? { min: round(today.min), max: round(today.max), chance: round(today.chance), sky: sky(today.code) } : null,
    readAt: forecast.readAt,
  };
}

export function describe(forecast: Forecast, count: number, now = Date.now()): string {
  const { place, days } = forecast;
  const today = dayIn(now, place.zone);
  const round = Math.round;
  const coming = days.filter(({ start }) => dayIn(start, place.zone) >= today).slice(0, count).map((day, i) => {
    const date = dayIn(day.start, place.zone);
    const name = date === today ? "Hoje" : new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: place.zone }).format(day.start);
    const times = i < 3 ? wetTimes(forecast, date, now) : [];
    return `${name}: ${round(day.min)} a ${round(day.max)} °C, ${sky(day.code)}, ${round(day.chance)}% de chance de chuva (${day.rain} mm)`
      + `${times.length ? `, chuva provável ${times.join(" e ")}` : ""}${day.gusts >= 50 ? `, rajadas de vento até ${round(day.gusts)} km/h` : ""}.`;
  });
  const { temperature, feels, wind, code } = forecast.now;
  return [`Tempo em ${place.name}, segundo a Open-Meteo. Agora: ${round(temperature)} °C, sensação de ${round(feels)} °C, ${sky(code)}, vento de ${round(wind)} km/h.`, ...coming].join("\n");
}

export type Warning = "rain" | "storm" | "wind";
/** Quanto tempo se espera antes de repetir o mesmo aviso. */
const REPEAT_MS: Readonly<Record<Warning, number>> = { rain: 6 * HOUR, storm: 18 * HOUR, wind: 18 * HOUR };

/** O aviso que vale a pena dar agora, se houver algum. De noite não se acorda ninguém. */
export function warningIn(forecast: Forecast, told: Readonly<Partial<Record<Warning, string>>>, now = Date.now()): { kind: Warning; text: string } | undefined {
  const { hours, place } = forecast;
  const clock = Number.parseInt(hourIn(now, place.zone), 10);
  if (clock < 8 || clock >= 22) return undefined;
  const city = place.name.split(",")[0]!;
  const quiet = (kind: Warning) => told[kind] !== undefined && now - Date.parse(told[kind]) < REPEAT_MS[kind];
  const ahead = (ms: number) => hours.filter(({ start }) => start > now && start <= now + ms);

  const storm = ahead(6 * HOUR).find((hour) => hour.code >= 95 && hour.chance >= 50);
  if (storm && !quiet("storm")) return { kind: "storm", text: `Há previsão de trovoada em ${city} por volta das ${hourIn(storm.start, place.zone)}.` };

  const today = forecast.days.find(({ start }) => dayIn(start, place.zone) === dayIn(now, place.zone));
  if (today && today.gusts >= 75 && !quiet("wind")) return { kind: "wind", text: `Vento forte hoje em ${city}, com rajadas de até ${Math.round(today.gusts)} km/h.` };

  // Se já chove, quem lá está sabe.
  const raining = hours.some((hour) => hour.start <= now && hour.start + HOUR > now && wet(hour));
  const rain = ahead(2 * HOUR).find(wet);
  if (rain && !raining && !quiet("rain") && !quiet("storm")) return { kind: "rain", text: `Deve começar a chover em ${city} por volta das ${hourIn(rain.start, place.zone)}.` };
  return undefined;
}

const plainWords = (text: string) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** A mensagem pode ser sobre o tempo: vale a pena já levar a previsão, em vez de o modelo a pedir e responder à segunda. */
export const mayAskWeather = (message: string): boolean =>
  / (como (?:esta|ta|vai estar|fica|vai ficar) o (?:tempo|dia)|previsao|chuva|chove|chover|chovendo|guarda chuva|temperatura|graus|frio|calor|casaco|vento|sol|clima|trovoada|tempo (?:hoje|amanha|la fora|para|pra)) /.test(plainWords(message));
