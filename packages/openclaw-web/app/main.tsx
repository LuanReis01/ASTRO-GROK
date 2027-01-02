import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Alerts } from "./alerts.ts";
import { App, openFromAlert } from "./App.tsx";
import { Fresh, nothingTyped } from "./fresh.ts";
import { startIsland } from "./island.ts";
import { startShortcuts } from "./shortcuts.ts";
import { Store } from "./store.ts";
import { fitKeyboard } from "./viewport.ts";
import { Enrol } from "./voice/enrol.ts";
import { Training } from "./voice/training.ts";
import { Voice } from "./voice/voice.ts";
import "./app.css";

openFromAlert();
fitKeyboard();
const store = new Store();
const voice = new Voice(store);
const training = new Training(store);
const enrol = new Enrol(store);
const alerts = new Alerts(store, (text, id) => voice.announce(text, id));
const fresh = new Fresh(() => {
  const { run, outgoing, attached } = store.get();
  return voice.idle && !run && !outgoing.length && !attached.length
    && ["ready", "done"].includes(training.get().kind) && ["ready", "done"].includes(enrol.get().kind) && nothingTyped();
});
let link = store.get().link.kind;
store.watch(() => {
  const before = link;
  link = store.get().link.kind;
  if (link === "online" && before !== "online") void fresh.check();
});
startIsland(store, voice);
startShortcuts(store, voice);
void store.start();
void alerts.start();
voice.restore();
createRoot(document.getElementById("root")!).render(<StrictMode><App store={store} voice={voice} training={training} enrol={enrol} alerts={alerts} /></StrictMode>);
