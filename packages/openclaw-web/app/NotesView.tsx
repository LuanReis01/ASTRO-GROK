import { memo, useEffect, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Stale, useReading, Waiting, type Access } from "./Panel.tsx";
import { VaultMap } from "./VaultMap.tsx";
import { matches, type Fact, type MemoryList } from "./panel.ts";
import { matchesNote, MOST_ON_VAULT, noteHref, withWikiLinks, type OpenNote, type VaultGraph } from "./vault.ts";

const PAGE: Components = {
  a: ({ href, children }) => {
    const note = noteHref(href);
    return note ? <a href={href}>{children}</a> : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  },
  img: ({ src, alt }) => <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noopener noreferrer">{alt || "imagem"}</a>,
  table: ({ children }) => <div className="wide"><table>{children}</table></div>,
};

const NoteText = memo(({ text }: { text: string }) => (
  <div className="rich"><Markdown remarkPlugins={[remarkGfm]} components={PAGE}>{text}</Markdown></div>
));

/** O cofre da pessoa: o gráfico das notas e das memórias, e o texto de cada uma. Só lê o que já está lá. */
export function NotesView({ store, online }: Access) {
  const { data, failed, reload } = useReading<VaultGraph>(store, "astro.notes.vault", online);
  const memory = useReading<MemoryList>(store, "astro.memory.list", online);
  const [wanted, setWanted] = useState("");
  const [chosen, setChosen] = useState<string>();
  const [note, setNote] = useState<OpenNote>();
  const [fact, setFact] = useState<Fact>();
  const [missing, setMissing] = useState(false);
  const paths = useMemo(() => data?.notes.map(({ path }) => path) ?? [], [data]);
  const shown = useMemo(() => (data?.notes ?? []).filter((one) => matchesNote(one, wanted)), [data, wanted]);
  const remembered = useMemo(() => (memory.data?.facts ?? []).filter(({ content }) => matches(content, wanted)), [memory.data, wanted]);
  const lit = wanted ? new Set([...shown.map(({ path }) => `note:${path}`), ...remembered.map(({ id }) => `fact:${id}`)]) : undefined;
  const label = (path: string, name: string) => shown.filter((one) => one.name === name).length > 1 ? path.replace(/\.(?:md|canvas|base)$/i, "") : name;

  const open = async (path: string) => {
    setChosen(`note:${path}`);
    setFact(undefined);
    setMissing(false);
    const found = await store.read<OpenNote>("astro.notes.note", { path }).catch((error: unknown) => { console.error(error); return undefined; });
    if (found === undefined) { setNote(undefined); setMissing(true); return; }
    setNote(found);
  };
  const openFact = (id: string) => {
    const found = (memory.data?.facts ?? []).find((one) => one.id === id);
    setChosen(`fact:${id}`);
    setNote(undefined);
    setMissing(false);
    setFact(found);
  };
  const pick = (id: string) => {
    if (id.startsWith("note:")) void open(id.slice("note:".length));
    else if (id.startsWith("fact:")) openFact(id.slice("fact:".length));
  };

  useEffect(() => {
    if (!chosen?.startsWith("note:") || !online) return;
    void open(chosen.slice("note:".length));
  }, [data, chosen, online]);

  if (!data) return <Waiting failed={failed} what="O cofre" onRetry={() => void reload()} />;

  return (
    <>
      <Stale failed={failed || memory.failed} />
      {data.total === 0 && remembered.length === 0
        ? <p className="quiet">O cofre ainda está vazio. As notas que você ou o ASTRO escreverem aparecem aqui.</p>
        : <label className="field">Procurar nas notas e na memória<input type="search" value={wanted} onChange={(event) => setWanted(event.target.value)} /></label>}
      {wanted && shown.length + remembered.length === 0 && <p className="quiet">Nada com essas palavras.</p>}
      {(shown.length > 0 || remembered.length > 0) && (
        <section aria-label="Gráfico do cofre">
          <VaultMap notes={shown} facts={remembered} subjects={memory.data?.subjects ?? []} chosen={chosen} wanted={lit} onPick={pick} />
          {data.more > 0 && !wanted && <p className="quiet">O gráfico mostra as {MOST_ON_VAULT} notas mudadas mais recentemente.</p>}
          <p className="quiet">Arraste para andar no gráfico. Toque numa nota ou numa memória para a abrir. As linhas juntam o que já está ligado.</p>
          <div className="subjects" role="group" aria-label="Notas do cofre">
            {shown.map(({ path, name }) => <button key={path} aria-pressed={chosen === `note:${path}`} onClick={() => void open(path)}>{label(path, name)}</button>)}
          </div>
          {remembered.length > 0 && (
            <div className="subjects" role="group" aria-label="Memórias no gráfico">
              {remembered.map(({ id, content }) => <button key={id} aria-pressed={chosen === `fact:${id}`} onClick={() => openFact(id)}>{content}</button>)}
            </div>
          )}
        </section>
      )}
      {missing && <p className="problem" role="alert">Não consegui abrir essa nota. Tente de novo.</p>}
      {note && <Opened note={note} paths={[...new Set([...paths, ...note.links, ...note.linked_from])]} onOpen={(path) => void open(path)} />}
      {fact && (
        <article className="opened" aria-label="Memória">
          <h2>Memória</h2>
          <p className="what">{fact.content}</p>
        </article>
      )}
    </>
  );
}

function Opened({ note, paths, onOpen }: { note: OpenNote; paths: readonly string[]; onOpen: (path: string) => void }) {
  return (
    <article className="opened" aria-label={note.name} onClick={(event) => {
      const link = (event.target as HTMLElement).closest("a");
      const path = noteHref(link?.getAttribute("href") ?? undefined);
      if (path === undefined) return;
      event.preventDefault();
      onOpen(path);
    }}>
      <h2>{note.name}</h2>
      <p className="quiet">{note.path}</p>
      {note.tooBig ? <p className="quiet">Esta nota é grande demais para eu mostrar aqui. Abra-a no Obsidian.</p>
        : note.kind === "canvas" ? <Canvas text={note.text} onOpen={onOpen} paths={paths} />
        : note.kind === "base" ? <pre className="note-source">{note.text}</pre>
        : <NoteText text={withWikiLinks(note.text, note.path, paths)} />}
      {note.more && <p className="quiet">O resto da nota fica para o Obsidian.</p>}
      {note.links.length > 0 && (
        <div className="subjects" role="group" aria-label="Notas ligadas">
          {note.links.map((path) => <button key={path} onClick={() => onOpen(path)}>{path.replace(/\.md$/i, "")}</button>)}
        </div>
      )}
      {note.linked_from.length > 0 && (
        <p className="quiet">Falam desta: {note.linked_from.map((path, i) => (
          <span key={path}>{i > 0 && ", "}<button className="link" onClick={() => onOpen(path)}>{path.replace(/\.md$/i, "")}</button></span>
        ))}</p>
      )}
      {note.missing.length > 0 && <p className="quiet">Ainda não existem: {note.missing.join(", ")}.</p>}
    </article>
  );
}

function Canvas({ text, paths, onOpen }: { text: string; paths: readonly string[]; onOpen: (path: string) => void }) {
  let nodes: Array<{ type?: string; text?: string; file?: string; url?: string }> = [];
  try {
    const canvas = JSON.parse(text) as { nodes?: unknown };
    if (Array.isArray(canvas.nodes)) nodes = canvas.nodes.filter((one) => typeof one === "object" && one !== null) as typeof nodes;
  } catch { return <pre className="note-source">{text}</pre>; }
  if (!nodes.length) return <p className="quiet">Este quadro ainda não tem nada.</p>;
  return (
    <ul className="rows" aria-label="O que está no quadro">
      {nodes.map((node, i) => (
        <li key={i}>
          {node.type === "file" && node.file
            ? (paths.includes(node.file)
              ? <button className="link" onClick={() => onOpen(node.file!)}>{node.file.replace(/\.md$/i, "")}</button>
              : <p className="what">{node.file}</p>)
            : node.type === "link" ? <p className="what">{node.url}</p>
            : <p className="what">{node.text || "Nota no quadro"}</p>}
        </li>
      ))}
    </ul>
  );
}
