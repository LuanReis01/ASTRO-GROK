import { useState } from "react";
import { ago } from "./panel.ts";
import { Sure, useReading, type ViewProps } from "./Panel.tsx";
import { isPhone } from "./phone.ts";
import type { NotesLink } from "./store.ts";

interface Notes { readonly notes: number; readonly vault: string; readonly devices: ReadonlyArray<{ readonly id: string; readonly name: string; readonly at: number; readonly seen: number | null }> }

/** As notas da pessoa no Obsidian: que aparelhos estão ligados, e como ligar este. */
export function NotesRow({ store, online }: Pick<ViewProps, "store" | "online">) {
  const { data, failed, reload } = useReading<Notes>(store, "astro.notes.get", online);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [made, setMade] = useState<NotesLink>();
  if (!data) return failed ? <li><p className="what">Notas no Obsidian</p><p className="problem">Não consegui ver como estão.</p></li> : null;
  const connect = async () => {
    setBusy(true);
    setProblem(false);
    const link = await store.connectNotes(isPhone() ? "Celular" : "Computador");
    setProblem(!link);
    setMade(link);
    await reload();
    setBusy(false);
  };
  return (
    <li>
      <p className="what">Notas no Obsidian</p>
      <p className="quiet">{data.notes === 0 ? "O cofre ainda está vazio." : data.notes === 1 ? "1 nota no cofre." : `${data.notes} notas no cofre.`} As mesmas notas no PC, no celular e comigo. O gráfico das notas e das memórias, e o texto, estão em Notas.</p>
      {data.devices.map(({ id, name, at, seen }) => (
        <div className="acts" key={id}>
          <span>{name}, {seen === null ? `ligado ${ago(at)}, ainda sem sincronizar` : `visto ${ago(seen)}`}</span>
          <Sure label="Desligar" question={`Desligar ${name}? As notas que ele já tem ficam lá.`} yes="Sim, desligar" disabled={!online} onYes={async () => { await store.disconnectNotes(id); if (made?.id === id) setMade(undefined); await reload(); }} />
        </div>
      ))}
      {made ? (
        <div className="edit" role="status">
          <p>Neste aparelho:</p>
          <ol>
            <li>No Obsidian, crie um cofre vazio com o nome {data.vault}, em maiúsculas, e deixe-o aberto.</li>
            <li>Em Configurações, Plugins da comunidade, instale e ative o Remotely Save. Ele pede que marque duas caixas e toque em “Agree”.</li>
            <li>Volte aqui e toque em “Ligar o Obsidian”. Ele avisa que guardou as configurações.</li>
            <li>Feche o Obsidian por completo e abra-o de novo. A partir daí sincroniza sozinho, em cerca de dez segundos.</li>
          </ol>
          <div className="acts"><a className="button" href={made.link}>Ligar o Obsidian</a><button onClick={() => setMade(undefined)}>Pronto</button></div>
          <p className="quiet">Este botão só serve neste aparelho e leva a senha dele. Não o compartilhe.</p>
        </div>
      ) : <div className="acts"><button disabled={!online || busy} onClick={() => void connect()}>Ligar este aparelho</button></div>}
      {problem && <p className="problem" role="alert">Não consegui ligar este aparelho. Tente de novo.</p>}
    </li>
  );
}
