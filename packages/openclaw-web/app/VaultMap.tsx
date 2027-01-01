import { useMemo } from "react";
import { nearNotes, placeVault, type VaultNote } from "./vault.ts";

const RADIUS = 5;

/** As notas como pontos, juntas pelas ligações que já estão escritas nelas. */
export function VaultMap({ notes, chosen, wanted, onPick }: {
  notes: readonly VaultNote[]; chosen: string | undefined; wanted: ReadonlySet<string> | undefined; onPick: (path: string) => void;
}) {
  const same = JSON.stringify(notes.map(({ path, name, links }) => [path, name, links]));
  const map = useMemo(() => placeVault(notes), [same]);
  const lit = useMemo(() => wanted ?? (chosen === undefined ? undefined : nearNotes(map, chosen)), [map, wanted, chosen]);
  const { dots, lines, size } = map;
  return (
    <svg className="map vault" viewBox={`${-size} ${-size} ${size * 2} ${size * 2}`} role="img" aria-label={`Gráfico com ${dots.length} ${dots.length === 1 ? "nota" : "notas"}`}>
      {lines.map(([a, b]) => {
        const from = dots[a]!, to = dots[b]!;
        return <line key={`${from.id} ${to.id}`} className={lit && !(lit.has(from.id) && lit.has(to.id)) ? "dim" : ""} x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
      })}
      {dots.map(({ id, name, x, y }) => (
        <g key={id} className={`note${lit && !lit.has(id) ? " dim" : ""}${id === chosen ? " chosen" : ""}`} transform={`translate(${x} ${y})`} onClick={() => onPick(id)}>
          <title>{name}</title>
          <circle className="touch" r="13" />
          <circle r={RADIUS} />
          <text y={-RADIUS - 4}>{name}</text>
        </g>
      ))}
    </svg>
  );
}
