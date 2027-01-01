import { useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from "react";

const MIN = 0.45;
const MAX = 3.2;

/** O gráfico cabe no ecrã, e dá para o puxar e aproximar sem perder o toque num ponto. */
export function GraphStage({ size, label, kind = "vault", children }: { size: number; label: string; kind?: string; children: ReactNode }) {
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | undefined>(undefined);
  const dragged = useRef(false);
  const box = `${-size} ${-size} ${size * 2} ${size * 2}`;

  const zoom = (next: number) => setView((now) => ({ ...now, k: Math.min(MAX, Math.max(MIN, next)) }));
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    zoom(view.k * (event.deltaY < 0 ? 1.12 : 0.9));
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const now = drag.current;
    if (!now) return;
    const dx = event.clientX - now.x, dy = event.clientY - now.y;
    if (Math.hypot(dx, dy) > 4) { now.moved = true; dragged.current = true; }
    if (!now.moved) return;
    const scale = (size * 2) / Math.max(event.currentTarget.clientWidth, 1);
    setView((was) => ({ ...was, x: now.vx + dx * scale / was.k, y: now.vy + dy * scale / was.k }));
  };
  const up = () => { drag.current = undefined; };

  return (
    <div className="graph">
      <div className="choices" role="group" aria-label="Mover o gráfico">
        <button type="button" onClick={() => zoom(view.k * 1.2)}>Aproximar</button>
        <button type="button" onClick={() => zoom(view.k / 1.2)}>Afastar</button>
        <button type="button" onClick={() => setView({ x: 0, y: 0, k: 1 })}>Centrar</button>
      </div>
      <div className="graph-stage" onWheel={onWheel} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onClickCapture={(event) => { if (dragged.current) { dragged.current = false; event.preventDefault(); event.stopPropagation(); } }}>
        <svg className={`map ${kind}`.trim()} viewBox={box} role="img" aria-label={label}>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>{children}</g>
        </svg>
      </div>
    </div>
  );
}
