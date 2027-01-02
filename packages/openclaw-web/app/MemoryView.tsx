import { useState, type FormEvent } from "react";
import { aboutFact, matches, type Fact, type MemoryList, type Procedure } from "./panel.ts";
import { MemoryMap } from "./MemoryMap.tsx";
import { OwnData } from "./OwnData.tsx";
import { Stale, useReading, Waiting, type Access } from "./Panel.tsx";
import { PinForm } from "./PinForm.tsx";

const KINDS = [["preference", "Como você gosta"], ["project", "Projetos"], ["fact", "Sobre você e a sua vida"]] as const;

/** O que o ASTRO se lembra, para ver, corrigir e apagar. */
export function MemoryView({ store, online, pin }: Access) {
  const { data, failed, reload } = useReading<MemoryList>(store, "astro.memory.list", online);
  const [wanted, setWanted] = useState("");
  const [notice, setNotice] = useState<string>();
  const [asMap, setAsMap] = useState(false);
  if (!data) return <Waiting failed={failed} what="A memória" onRetry={() => void reload()} />;

  const facts = data.facts.filter(({ content }) => matches(content, wanted));
  const found = ({ name, useWhen, steps, knowledge, quality, examples }: Procedure) => matches(`${name} ${useWhen} ${steps} ${knowledge} ${quality} ${examples}`, wanted);
  const procedures = data.procedures.filter(found);
  const ready = data.ready.filter(found);
  const done = async (text: string) => { setNotice(text); await reload(); };
  const shared = { store, online, pin, onDone: done };
  return (
    <>
      <Stale failed={failed} />
      {data.facts.length + data.procedures.length === 0
        ? <p className="quiet">Ainda não guardei nada. Conte algo na conversa, como “Prefiro reuniões de manhã”, e aparece aqui.</p>
        : <label className="field">Procurar na memória<input type="search" value={wanted} onChange={(event) => setWanted(event.target.value)} /></label>}
      {data.facts.length > 1 && (
        <div className="choices" role="group" aria-label="Como ver a memória">
          <button aria-pressed={!asMap} onClick={() => setAsMap(false)}>Lista</button>
          <button aria-pressed={asMap} onClick={() => setAsMap(true)}>Mapa</button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {!wanted && (data.contradictions?.length ?? 0) > 0 && (
        <section aria-label="Contradições">
          <h2>Contradições <span className="quiet">{data.contradictions!.length}</span></h2>
          <p className="quiet">Estas duas lembranças não podem ser as duas verdade. Corrija ou esqueça uma delas. Esquecer pede o PIN.</p>
          <ul className="rows">{data.contradictions!.map((clash) => {
            const left = data.facts.find((fact) => fact.id === clash.a);
            const right = data.facts.find((fact) => fact.id === clash.b);
            if (!left || !right) return null;
            return <li key={`${clash.a}-${clash.b}`}><p className="what">{left.content}</p><p className="what">{right.content}</p><p className="quiet">{clash.why}</p></li>;
          })}</ul>
        </section>
      )}
      {wanted && facts.length + procedures.length + ready.length === 0 && <p className="quiet">Nada com essas palavras.</p>}
      {asMap && data.facts.length > 1 ? <MemoryMap facts={data.facts} subjects={data.subjects} wanted={wanted} row={(fact) => <FactRow key={fact.id} fact={fact} {...shared} />} /> : KINDS.map(([kind, name]) => {
        const some = facts.filter((fact) => fact.kind === kind);
        return some.length > 0 && (
          <section key={kind} aria-label={name}>
            <h2>{name} <span className="quiet">{some.length}</span></h2>
            <ul className="rows">{some.map((fact) => <FactRow key={fact.id} fact={fact} {...shared} />)}</ul>
          </section>
        );
      })}
      {procedures.length > 0 && (
        <section aria-label="O que você me ensinou a fazer">
          <h2>O que você me ensinou a fazer <span className="quiet">{procedures.length}</span></h2>
          <ul className="rows">{procedures.map((one) => <ProcedureRow key={one.name} procedure={one} {...shared} />)}</ul>
        </section>
      )}
      {ready.length > 0 && (
        <section aria-label="O que eu já sei fazer passo a passo">
          <h2>O que eu já sei fazer passo a passo <span className="quiet">{ready.length}</span></h2>
          <ul className="rows">{ready.map((one) => <li key={one.name}><ProcedureText procedure={one} /></li>)}</ul>
        </section>
      )}
      {data.more > 0 && <p className="quiet">Há mais {data.more} coisas antigas que não aparecem aqui. Pergunte por elas na conversa.</p>}
      {!wanted && <OwnData store={store} online={online} pin={pin} />}
    </>
  );
}

interface RowProps extends Access { readonly onDone: (text: string) => Promise<void> }

function FactRow({ fact, store, online, pin, onDone }: RowProps & { fact: Fact }) {
  const [doing, setDoing] = useState<"correct" | "forget">();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const correct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const content = String(new FormData(event.currentTarget).get("content")).trim();
    if (content === fact.content) return setDoing(undefined);
    setBusy(true);
    const result = await store.act("astro_memory_correct", { id: fact.id, content, origin: "user" });
    setBusy(false);
    setProblem(result.problem);
    if (!result.problem) await onDone("Corrigido.");
  };
  const forget = async (typed: string) => {
    const result = await store.act("astro_memory_forget", { id: fact.id, content: fact.content }, typed);
    if (!result.problem) await onDone("Esquecido, de vez.");
    return result.problem;
  };
  return (
    <li>
      {doing === "correct" ? (
        <form className="edit" onSubmit={(event) => void correct(event)}>
          <label className="field">Como é na verdade<textarea name="content" rows={3} required maxLength={2000} defaultValue={fact.content} autoFocus /></label>
          <div className="choices">
            <button type="button" disabled={busy} onClick={() => setDoing(undefined)}>Cancelar</button>
            <button className="primary" disabled={busy || !online}>Guardar</button>
          </div>
        </form>
      ) : (
        <div className="line wrapping">
          <div className="body"><p className="what">{fact.content}</p><p className="quiet">{aboutFact(fact)}</p></div>
          {!doing && (
            <div className="acts">
              <button disabled={!online} aria-label={`Corrigir: ${fact.content}`} onClick={() => { setProblem(undefined); setDoing("correct"); }}>Corrigir</button>
              <button disabled={!online} aria-label={`Esquecer: ${fact.content}`} onClick={() => { setProblem(undefined); setDoing("forget"); }}>Esquecer</button>
            </div>
          )}
        </div>
      )}
      {doing === "forget" && (
        <div className="edit">
          <p>Apago isto de vez, com todas as versões anteriores.</p>
          <PinForm store={store} exists={pin} action="Esquecer" refuse="Cancelar" onPin={forget} onRefuse={() => setDoing(undefined)} />
        </div>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </li>
  );
}

function ProcedureText({ procedure: { name, useWhen, steps, knowledge, quality, examples } }: { procedure: Procedure }) {
  return (
    <>
      <p className="what">{name}</p>
      <p className="quiet">{useWhen}</p>
      <details><summary>Ver os passos</summary><p className="steps">{steps}</p>
        {([["O que é preciso saber", knowledge], ["Como tem de ficar", quality], ["Exemplos", examples]] as const).map(([title, content]) => content && <p key={title} className="steps"><strong>{title}</strong>{`\n${content}`}</p>)}
      </details>
    </>
  );
}

function ProcedureRow({ procedure, store, online, pin, onDone }: RowProps & { procedure: Procedure }) {
  const [forgetting, setForgetting] = useState(false);
  const { name } = procedure;
  const forget = async (typed: string) => {
    const { problem } = await store.act("astro_procedure_forget", { name }, typed);
    if (!problem) await onDone("Esquecido, de vez.");
    return problem;
  };
  return (
    <li>
      <ProcedureText procedure={procedure} />
      {forgetting
        ? <PinForm store={store} exists={pin} action="Esquecer" refuse="Cancelar" onPin={forget} onRefuse={() => setForgetting(false)} />
        : <div className="acts"><button disabled={!online} aria-label={`Esquecer: ${name}`} onClick={() => setForgetting(true)}>Esquecer</button></div>}
    </li>
  );
}
