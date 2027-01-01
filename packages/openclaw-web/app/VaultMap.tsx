import { useMemo } from "react";
import { GraphStage } from "./GraphStage.tsx";
import { nearNotes, placeWeb, type VaultNote, type WebFact, type WebSubject } from "./vault.ts";

const RADIUS = { note: 5, fact: 4 } as const;

/** As notas e as memórias como pontos, juntas pelas ligações que já existem. */
export function VaultMap({ notes, facts, subjects, chosen, wanted, onPick }: {
  notes: readonly VaultNote[]; facts: readonly WebFact[]; subjects: readonly WebSubject[];
  chosen: string | undefined; wanted: ReadonlySet<string> | undefined; onPick: (id: string) => void;
}) {
  const same = JSON.stringify([
    notes.map(({ path, name, links, words }) => [path, name, links, words]),
    facts.map(({ id, content }) => [id, content]),
    subjects,
  ]);
  const map = useMemo(() => placeWeb(notes, facts, subjects), [same]);
  const lit = useMemo(() => wanted ?? (chosen === undefined ? undefined : nearNotes(map, chosen)), [map, wanted, chosen]);
  const { dots, lines, size } = map;
  const notesOn = dots.filter(({ what }) => what === "note").length;
  const factsOn = dots.filter(({ what }) => what === "fact").length;
  const label = factsOn
    ? `Gráfico com ${notesOn} ${notesOn === 1 ? "nota" : "notas"} e ${factsOn} ${factsOn === 1 ? "memória" : "memórias"}`
    : `Gráfico com ${notesOn} ${notesOn === 1 ? "nota" : "notas"}`;
  return (
    <GraphStage size={size} label={label}>
      {lines.map(([a, b]) => {
        const from = dots[a]!, to = dots[b]!;
        return <line key={`${from.id} ${to.id}`} className={lit && !(lit.has(from.id) && lit.has(to.id)) ? "dim" : ""} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
      })}
      {dots.map(({ id, name, what, x, y }) => (
        <g key={id} className={`${what}${lit && !lit.has(id) ? " dim" : ""}${id === chosen ? " chosen" : ""}`} transform={`translate(${x} ${y})`} onClick={() => onPick(id)}>
          <title>{name}</title>
          <circle className="touch" r="13" />
          <circle r={RADIUS[what]} />
          <text y={-RADIUS[what] - 4}>{name}</text>
        </g>
      ))}
    </GraphStage>
  );
}
