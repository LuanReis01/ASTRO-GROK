import { useMemo, useState, type ReactNode } from "react";
import { GraphStage } from "./GraphStage.tsx";
import { MOST_ON_MAP, near, placeMemories } from "./map.ts";
import { matches, type Fact, type Subject } from "./panel.ts";

const RADIUS = { me: 9, kind: 7, subject: 5.5, fact: 3.5 } as const;

/** As memórias como pontos, juntas pelos assuntos que partilham. Quem não vê o desenho tem os assuntos em botões e tudo na lista. */
export function MemoryMap({ facts, subjects, wanted, row }: {
  facts: readonly Fact[]; subjects: readonly Subject[]; wanted: string; row: (fact: Fact) => ReactNode;
}) {
  const [chosen, setChosen] = useState<string>();
  // A vista relê-se de 15 em 15 segundos: só se volta a arrumar se mudou alguma coisa.
  const same = JSON.stringify([facts.slice(0, MOST_ON_MAP).map(({ id, kind, content }) => [id, kind, content]), subjects]);
  const map = useMemo(() => placeMemories(facts, subjects), [same]);
  const lit = useMemo(() => {
    if (wanted) return new Set(map.dots.filter(({ name }) => matches(name, wanted)).map(({ id }) => id));
    return chosen === undefined ? undefined : near(map, chosen);
  }, [map, wanted, chosen]);
  const pick = (id: string) => setChosen((now) => now === id ? undefined : id);
  const { dots, lines, size } = map;
  const onMap = dots.filter(({ what }) => what === "subject");
  const about = dots.find(({ id }) => id === chosen);
  // Um género acende o mapa, mas a lista dele já existe. Aqui mostra-se o que se escolheu e o que lhe está ligado.
  const listed = wanted ? facts.filter(({ id }) => lit!.has(id)) : about && (about.what === "fact" || about.what === "subject") ? facts.filter(({ id }) => lit!.has(id)) : [];
  return (
    <section aria-label="Mapa da memória">
      <GraphStage size={size} kind="" label={`Mapa com ${dots.filter(({ what }) => what === "fact").length} memórias e ${onMap.length} assuntos em comum`}>
        {lines.map(([a, b]) => {
          const from = dots[a]!, to = dots[b]!;
          return <line key={`${from.id} ${to.id}`} className={lit && !(lit.has(from.id) && lit.has(to.id)) ? "dim" : ""} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
        })}
        {dots.map(({ id, what, name, x, y }) => (
          <g key={id} className={`${what}${lit && !lit.has(id) ? " dim" : ""}${id === chosen ? " chosen" : ""}`} transform={`translate(${x} ${y})`} onClick={() => pick(id)}>
            <title>{name}</title>
            {/* O dedo precisa de mais espaço do que o ponto. */}
            <circle className="touch" r="13" />
            <circle r={RADIUS[what]} />
            {what !== "fact" && <text y={-RADIUS[what] - 4}>{name}</text>}
          </g>
        ))}
      </GraphStage>
      {facts.length > MOST_ON_MAP && <p className="quiet">O mapa mostra as {MOST_ON_MAP} memórias mais recentes.</p>}
      {onMap.length > 0
        ? <div className="subjects" role="group" aria-label="Assuntos em comum">{onMap.map(({ id, name }) => <button key={id} aria-pressed={id === chosen} onClick={() => pick(id)}>{name}</button>)}</div>
        : <p className="quiet">Ainda não há duas memórias que falem do mesmo. As ligações aparecem à medida que você conta mais.</p>}
      {listed.length > 0 && <ul className="rows" aria-label="Memórias escolhidas no mapa">{listed.map(row)}</ul>}
    </section>
  );
}
