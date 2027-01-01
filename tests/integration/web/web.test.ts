import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { Browser, Page } from "playwright-core";
import { answer, script, startFakeModel } from "../fake-model.ts";
import { makeFile } from "../../../packages/openclaw-documents/src/make.ts";
import { startGateway, type Gateway } from "../gateway.ts";
import { IPHONE, PC, type Screen, openTalk, closeTalk } from "./browser.ts";
import { pair as pairClient } from "../paired.ts";
import { startLine } from "./line.ts";
import { startServe } from "./serve.ts";
import { makePdf } from "../pdfs.ts";

/** Se existir, guarda aqui uma imagem de cada ecrã. */
const SHOTS = process.env["ASTRO_SHOTS"];
const NO_DATABASE = "postgres://ninguem@127.0.0.1:1/nada";

interface Visitor {
  readonly page: Page;
  /** Pedidos feitos para fora do Gateway e erros da página. */
  readonly strays: string[];
}

describe("página do ASTRO num Gateway real", { timeout: 180_000 }, () => {
  let gw: Gateway;
  let model: Awaited<ReturnType<typeof startFakeModel>>;
  let serve: Awaited<ReturnType<typeof startServe>>;
  let line: Awaited<ReturnType<typeof startLine>>;
  const browsers: Browser[] = [];
  let pc: Visitor;
  let iphone: Visitor;

  before(async () => {
    [model, serve] = await Promise.all([startFakeModel(), startServe()]);
    gw = await startGateway({ plugin: true, publicOrigin: serve.origin, memory: { databaseUrl: NO_DATABASE, modelBaseUrl: model.baseUrl } });
    serve.to(gw.port);
    line = await startLine(gw.port);
  });
  after(async () => {
    await Promise.all(browsers.map((b) => b.close()));
    await line?.stop();
    await serve?.stop();
    await gw?.stop();
    await model?.stop();
  });

  const address = () => `http://127.0.0.1:${gw.port}/astro/`;

  async function visit(screen: Screen, origin: string): Promise<Visitor> {
    const browser = await screen.launch();
    browsers.push(browser);
    const context = await browser.newContext(screen.options);
    context.setDefaultTimeout(20_000);
    const page = await context.newPage();
    const strays: string[] = [];
    page.on("request", (r) => { if (new URL(r.url()).origin !== origin) strays.push(r.url()); });
    page.on("pageerror", (e) => strays.push(String(e)));
    await page.goto(`${origin}/astro/`);
    return { page, strays };
  }

  async function pair({ page }: Visitor): Promise<void> {
    await page.getByRole("button", { name: "Pedir código" }).click();
    const command = await page.locator(".command").innerText();
    const code = command.match(/^sudo astro aprovar ([A-Z0-9]{4}-[A-Z0-9]{4})$/)?.[1];
    assert.ok(code, command);
    await gw.cli("pair", code, "--yes");
    await page.getByRole("button", { name: "Ligar a escuta" }).waitFor();
    assert.equal(await page.getByLabel("Mensagem", { exact: true }).isVisible(), false, "à entrada só está o ASTRO");
  }

  const write = async (page: Page, text: string) => {
    await page.getByLabel("Mensagem", { exact: true }).fill(text);
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
  };
  const idle = (page: Page) => page.getByRole("button", { name: "Enviar", exact: true }).waitFor();
  const said = (page: Page, text: string | RegExp) => page.locator(".said", { hasText: text });
  const reply = (page: Page, text: string | RegExp) => page.locator(".reply:not(.live)", { hasText: text });
  const shot = async (page: Page, name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
  };

  test("a página é pública, mas só ela, e não carrega nada de fora", async () => {
    const res = await fetch(address());
    assert.equal(res.status, 200);
    const policy = res.headers.get("content-security-policy") ?? "";
    assert.match(policy, /default-src 'none'/);
    assert.match(policy, /img-src 'self'/);
    // Só deixa compilar WebAssembly, que a escuta da palavra usa. O "eval" de JavaScript continua proibido.
    assert.match(policy, /script-src 'self' 'wasm-unsafe-eval';/);
    assert.doesNotMatch(policy.replace("'wasm-unsafe-eval'", ""), /unsafe|\*/);
    assert.equal((await fetch(address().slice(0, -1), { redirect: "manual" })).headers.get("location"), "/astro/");
    for (const path of ["package.json", "..%2f..%2fpackage.json", "%2e%2e/index.js"]) {
      assert.equal((await fetch(address() + path)).status, 404, path);
    }
    assert.equal((await fetch(address(), { method: "POST" })).status, 405);
  });

  test("sem aprovação não se chega à conversa", async () => {
    pc = await visit(PC, serve.origin);
    await pc.page.getByRole("button", { name: "Pedir código" }).waitFor();
    assert.equal(await pc.page.getByLabel("Mensagem", { exact: true }).count(), 0);
    await shot(pc.page, "pc-ligar");
  });

  test("um código aprovado na VM liga o PC pela rede privada, sem copiar o token", async () => {
    await pair(pc);
    await shot(pc.page, "pc-so-astro");
    await openTalk(pc.page);
    await shot(pc.page, "pc-nova");
  });

  test("o iPhone liga-se da mesma maneira", async () => {
    iphone = await visit(IPHONE, `http://127.0.0.1:${line.port}`);
    await shot(iphone.page, "iphone-ligar");
    await pair(iphone);
    await shot(iphone.page, "iphone-so-astro");
    await openTalk(iphone.page);
    await shot(iphone.page, "iphone-nova");
  });

  test("a resposta aparece enquanto é escrita e fica no histórico", async () => {
    const { page } = iphone;
    const text = "**Boa ideia.** Três coisas para levar:\n\n1. Água\n2. Protetor solar\n3. Um casaco, porque o vento não lê a previsão\n\n| Dia | Tempo |\n| --- | --- |\n| Sábado | Sol |\n| Domingo | Nuvens |";
    await write(page, answer("O que levo para a praia em dezembro?", { text, pauseMs: 60 }));
    await page.locator(".live").waitFor();
    await reply(page, "o vento não lê a previsão").waitFor();
    await idle(page);
    assert.equal(await page.locator(".reply strong").innerText(), "Boa ideia.");
    assert.equal(await page.locator(".said").count(), 1);
    assert.equal(await page.locator(".reply").count(), 1);
    await shot(page, "iphone-conversa");
  });

  test("a conversa do iPhone continua no PC, nos dois sentidos", async () => {
    const { page } = pc;
    await page.getByRole("navigation").getByRole("listitem").getByRole("button").first().click();
    await reply(page, "o vento não lê a previsão").waitFor();
    await write(page, answer("E no domingo?", { text: "Domingo pede um guarda-chuva por perto." }));
    await reply(page, "guarda-chuva").waitFor();
    await said(iphone.page, "E no domingo?").waitFor();
    await reply(iphone.page, "guarda-chuva").waitFor();
    await shot(page, "pc-conversa");
    await iphone.page.getByRole("button", { name: "Lista de conversas" }).click();
    await iphone.page.getByRole("navigation", { name: "Conversas" }).getByRole("img", { name: "ASTRO" }).waitFor();
    await shot(iphone.page, "iphone-conversas");
    await iphone.page.getByRole("navigation").getByRole("listitem").getByRole("button").first().click();
    await reply(iphone.page, "guarda-chuva").waitFor();
  });

  test("ao recarregar, continua na mesma conversa sem pedir código", async () => {
    await pc.page.reload();
    await reply(pc.page, "guarda-chuva").waitFor();
    assert.equal(await pc.page.locator(".said").count(), 2);
  });

  test("o painel só abre sozinho se a pessoa quiser, neste aparelho", async () => {
    const fresh = async () => {
      const page = await pc.page.context().newPage();
      await page.goto(pc.page.url().split("?")[0]!);
      await page.locator(".orb").waitFor();
      return page;
    };
    const plain = await fresh();
    await plain.getByRole("button", { name: "Conversas", exact: true }).waitFor();
    assert.equal(await plain.locator(".talk.open, .widget, .ear .state").count(), 0, "só o Eclipse");
    await plain.close();
    await pc.page.getByLabel("Abrir já com o painel").check();
    const full = await fresh();
    await full.locator(".talk.open .widget").first().waitFor();
    // Fechado nesta janela, fica fechado ao recarregar.
    await closeTalk(full);
    await full.reload();
    await full.getByRole("button", { name: "Conversas", exact: true }).waitFor();
    await full.close();
    await pc.page.getByLabel("Abrir já com o painel").uncheck();
  });

  test("com muitas conversas, procura-se pelo título e pelo que se disse", async () => {
    const client = await pairClient(gw);
    const made: string[] = [];
    try {
      for (const name of ["Viagem a São Paulo", "Receitas", "Carro", "Contas", "Presentes", "Treinos", "Livros"]) {
        const { key } = await client.request("sessions.create", { displayName: name }) as { key: string };
        made.push(key);
        await client.request("chat.inject", { sessionKey: key, message: name === "Receitas" ? "O bolo de cenoura da avó" : name });
      }
      const list = pc.page.getByRole("navigation", { name: "Conversas" });
      await pc.page.getByLabel("Procurar conversa").fill("sao paulo");
      await list.getByRole("button", { name: /Receitas/ }).waitFor({ state: "detached" });
      assert.equal(await list.getByRole("listitem").count(), 1);
      await list.getByRole("button", { name: /São Paulo/ }).waitFor();
      await pc.page.getByLabel("Procurar conversa").fill("cenoura");
      await list.getByRole("button", { name: /São Paulo/ }).waitFor({ state: "detached" });
      await list.getByRole("button", { name: /Receitas/ }).waitFor();
      assert.equal(await list.getByRole("listitem").count(), 1);
      await pc.page.getByLabel("Procurar conversa").fill("nada disto");
      await pc.page.getByText("Nenhuma conversa com essas palavras.").waitFor();
      await pc.page.getByLabel("Procurar conversa").fill("");
    } finally {
      for (const key of made) await client.request("sessions.delete", { key });
      client.close();
    }
  });

  test("enquanto responde ao que se escreveu, o estado diz que está pensando", async () => {
    const { page } = pc;
    await write(page, answer("Pensa devagar", { text: "Um dois três quatro cinco", pauseMs: 300 }));
    await page.locator(".ear .state", { hasText: "Pensando" }).waitFor();
    await reply(page, "quatro cinco").waitFor();
    await page.locator(".ear .state", { hasText: "Escuta desligada" }).waitFor();
  });

  test("se o Gateway aceita a ligação e não responde, desiste e liga outra vez", async () => {
    serve.mute(true);
    await pc.page.reload();
    await pc.page.locator(".banner", { hasText: "Sem conexão" }).waitFor();
    serve.mute(false);
    await reply(pc.page, "guarda-chuva").waitFor({ timeout: 25_000 });
  });

  test("parar interrompe a resposta e guarda o que já tinha chegado", async () => {
    const { page } = pc;
    await write(page, answer("Conta até cem", { text: Array.from({ length: 100 }, (_, i) => `n${i}`).join(" "), pauseMs: 100 }));
    await page.locator(".live", { hasText: "n2" }).waitFor();
    await page.getByRole("button", { name: "Parar a resposta" }).click();
    await page.getByText("Resposta interrompida.").waitFor();
    await idle(page);
    assert.equal(await page.locator(".reply", { hasText: "n99" }).count(), 0);
  });

  for (const [choice, outcome] of [["Recusar", "deny"], ["Autorizar uma vez", "allow-once"]] as const) {
    test(`o pedido de autorização aparece nos dois ecrãs e aceita "${choice}"`, async () => {
      const forget = { tool: "astro_memory_forget", args: { id: "00000000-0000-0000-0000-000000000000", content: "O carro é um Clio" } };
      await write(pc.page, script(`Esqueça o carro (${outcome})`, forget));
      const card = (page: Page) => page.getByRole("alertdialog");
      await Promise.all([pc, iphone].map(({ page }) => card(page).waitFor()));
      // Com a conversa fechada, o pedido continua à vista, e uma só vez.
      await closeTalk(iphone.page);
      await card(iphone.page).waitFor();
      assert.equal(await iphone.page.getByLabel("Mensagem", { exact: true }).isVisible(), false);
      assert.match(await card(iphone.page).innerText(), /Apagar isto da memória.*O carro é um Clio/s);
      await shot(iphone.page, `iphone-autorizar-${outcome}`);
      if (outcome === "allow-once") {
        // Apagar é de nível 3. Ainda não há PIN: cria-se ali mesmo.
        await card(iphone.page).getByLabel("PIN novo").fill("482913");
        await card(iphone.page).getByLabel("Repita o PIN").fill("482913");
      }
      await card(iphone.page).getByRole("button", { name: choice }).click();
      await Promise.all([pc, iphone].map(({ page }) => card(page).waitFor({ state: "detached" })));
      await openTalk(iphone.page);
      await idle(pc.page);
      // O modelo recebe o que a ferramenta devolveu: recusada, ou tentada sem base de dados.
      const refused = /Denied by user/.test(model.lastRequest().split(`(${outcome})`).at(-1) ?? "");
      assert.equal(refused, outcome === "deny");
    });
  }

  test("um histórico longo carrega-se para trás, por ordem e sem falhas", async () => {
    const client = await pairClient(gw);
    try {
      const { key } = await client.request("sessions.create", { displayName: "Conversa comprida" }) as { key: string };
      for (let i = 1; i <= 100; i++) await client.request("chat.inject", { sessionKey: key, message: `nota ${i}.` });
      const { page } = pc;
      await page.getByRole("navigation").getByRole("button", { name: /Conversa comprida/ }).click();
      await reply(page, "nota 100.").waitFor();
      assert.equal(await reply(page, /^nota 1\.$/).count(), 0);
      await page.getByRole("button", { name: "Mostrar mensagens anteriores" }).click();
      await reply(page, /^nota 1\.$/).waitFor();
      assert.deepEqual(await page.locator(".reply").allInnerTexts(), Array.from({ length: 100 }, (_, i) => `nota ${i + 1}.`));
      await client.request("chat.inject", { sessionKey: key, message: "nota 101." });
      await reply(page, "nota 101.").waitFor();
      assert.equal(await page.locator(".reply").count(), 101);
      await page.goBack();
      await page.locator(".said").first().waitFor();
    } finally {
      client.close();
    }
  });

  test("conteúdo do modelo não corre como código nem carrega imagens", async () => {
    const { page } = pc;
    await write(page, answer("Mostra", {
      text: "Pronto <img src=x onerror=\"document.title='mau'\"> ![segredo](https://example.com/x.png?d=1) [aqui](javascript:document.title='mau') fim",
    }));
    await reply(page, "Pronto").waitFor();
    await idle(page);
    assert.equal(await page.locator(".reply img").count(), 0);
    assert.equal(await page.locator('a[href^="javascript"]').count(), 0);
    assert.equal(await page.title(), "ASTRO");
  });

  test("um texto começado por / é uma mensagem, não um comando do OpenClaw", async () => {
    const { page } = pc;
    await write(page, answer("/status", { text: "Isto veio do modelo." }));
    await reply(page, "Isto veio do modelo.").waitFor();
  });

  const PDF = { name: "Contrato de arrendamento.pdf", mimeType: "application/pdf", buffer: makePdf([["Contrato"], ["Assinaturas"]]) };
  /** Uma foto grande, feita no próprio navegador. */
  const photo = async (page: Page) => ({
    name: "talão.png", mimeType: "image/png",
    buffer: Buffer.from(await page.evaluate(() => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 2250 });
      const pen = canvas.getContext("2d")!;
      pen.fillStyle = "#e8e2d4";
      pen.fillRect(0, 0, 3000, 2250);
      pen.fillStyle = "#222";
      pen.font = "160px sans-serif";
      ["MERCADO DO BAIRRO", "Café        3,20", "Pão         1,80", "TOTAL       5,00"].forEach((line, i) => pen.fillText(line, 500, 600 + i * 330));
      return canvas.toDataURL("image/png").split(",")[1]!;
    }), "base64"),
  });
  const choose = (page: Page, ...files: Array<{ name: string; mimeType: string; buffer: Buffer }>) => page.locator('input[type="file"]').setInputFiles(files);

  test("um PDF e uma foto vão com a mensagem, e aparecem nos dois aparelhos", async () => {
    const { page } = iphone;
    const key = decodeURIComponent(new URL(pc.page.url()).hash.slice(2));
    await page.goto(`${page.url().split("#")[0]}#/${encodeURIComponent(key)}`);
    await choose(page, PDF, await photo(page));
    const waiting = page.getByRole("list", { name: "Arquivos para enviar" });
    await waiting.getByText("2 páginas").waitFor();
    await waiting.getByRole("img", { name: "talão.png" }).waitFor();
    await shot(page, "iphone-anexar");
    await write(page, answer("O talão bate certo com o contrato?", { text: "Bate: são 5,00 €." }));
    await reply(page, "Bate: são 5,00").waitFor();
    assert.match(model.lastRequest(), /enviou com esta mensagem[^\n]*Contrato de arrendamento\.pdf[^\n]*talão\.png/);
    assert.equal(await waiting.count(), 0);
    for (const { page: screen } of [iphone, pc]) {
      const mine = said(screen, "O talão bate certo");
      await mine.getByText("Contrato de arrendamento.pdf").waitFor();
      const picture = mine.getByRole("img", { name: "talão.png" });
      await picture.waitFor();
      // A foto encolhe no aparelho, antes de sair.
      await screen.waitForFunction((img) => (img as HTMLImageElement).naturalWidth === 2000, await picture.elementHandle());
      // A foto cresce depois de a conversa já estar no fim: a resposta não pode ficar escondida.
      await screen.waitForFunction(() => { const box = document.querySelector(".scroller")!; return box.scrollHeight - box.scrollTop - box.clientHeight < 2; });
    }
    await shot(page, "iphone-documentos");
    await shot(pc.page, "pc-documentos");
  });

  test("uma mensagem de WhatsApp fica pronta na página, com a conversa aberta ou fechada, e é a pessoa que a envia", async () => {
    const card = (page: Page) => page.getByRole("region", { name: "Mensagem para Ana" }).filter({ visible: true });
    const text = "Oi, Ana! Chego às 8h & levo o vinho.";
    await write(pc.page, script("Manda uma mensagem à Ana", { tool: "astro_message", args: { text, name: "Ana", phone: "+351 912 345 678" } }));
    await card(pc.page).waitFor();
    await idle(pc.page);
    await card(pc.page).getByText(text).waitFor();
    await card(pc.page).getByText("+351912345678, por enviar").waitFor();
    const link = card(pc.page).getByRole("link", { name: "Abrir no WhatsApp" });
    assert.equal(await link.getAttribute("href"), `https://wa.me/351912345678?text=${encodeURIComponent(text)}`);
    assert.equal(await link.getAttribute("target"), "_blank");
    await shot(pc.page, "pc-mensagem");
    const { page } = iphone;
    await card(page).waitFor();
    await closeTalk(page);
    await card(page).getByRole("link", { name: "Abrir no WhatsApp" }).waitFor();
    await shot(page, "iphone-mensagem");
    await card(page).getByRole("button", { name: "Fechar", exact: true }).click();
    assert.equal(await card(page).count(), 0);
    await openTalk(page);
  });

  test("um documento feito pelo ASTRO vê-se e baixa-se no PC, e partilha-se no iPhone", async () => {
    const card = (page: Page) => page.getByRole("region", { name: "Documento: Despesas de dezembro.xlsx" });
    const content = "| Dia | O quê | Valor |\n|---|---|---|\n| 02/12/2026 | Supermercado | 84,35 € |\n| 05/12/2026 | Renda | 750 € |\n| 20/12/2026 | Telemóvel | 15,99 € |\n| | **Total** | **=SUM()** |";
    await write(pc.page, script("Faz uma planilha com as despesas do mês", { tool: "astro_document_write", args: { format: "excel", name: "Despesas de dezembro", content } }));
    await card(pc.page).waitFor();
    await idle(pc.page);
    await card(pc.page).getByRole("button", { name: "Ver aqui" }).click();
    await card(pc.page).getByRole("cell", { name: "850,34 €" }).waitFor();
    await shot(pc.page, "pc-documento-feito");
    const [download] = await Promise.all([pc.page.waitForEvent("download"), card(pc.page).getByRole("button", { name: "Baixar" }).click()]);
    assert.equal(download.suggestedFilename(), "Despesas de dezembro.xlsx");
    await card(pc.page).getByRole("button", { name: "Fechar" }).click();

    const { page } = iphone;
    await page.evaluate(() => {
      const shared: string[] = [];
      Object.assign(navigator, { canShare: () => true, share: async ({ files }: { files: File[] }) => { shared.push(`${files[0]!.name} ${files[0]!.type} ${files[0]!.size > 1000}`); } });
      Object.assign(window, { shared });
    });
    await card(page).getByRole("button", { name: "Abrir ou compartilhar" }).click();
    assert.deepEqual(await page.evaluate(() => (window as unknown as { shared: string[] }).shared), ["Despesas de dezembro.xlsx application/vnd.openxmlformats-officedocument.spreadsheetml.sheet true"]);
    await card(page).getByRole("button", { name: "Ver aqui" }).click();
    await card(page).getByRole("cell", { name: "850,34 €" }).waitFor();
    await shot(page, "iphone-documento-feito");
    await card(page).getByRole("button", { name: "Fechar" }).click();
    await closeTalk(page);
    await card(page).getByRole("button", { name: "Abrir ou compartilhar" }).waitFor();
    await shot(page, "iphone-documento-so-astro");
    // Com a conversa aberta, o cartão do lado do ASTRO não se repete.
    await card(page).getByRole("button", { name: "Fechar", exact: true }).first().click();
    assert.equal(await card(page).filter({ visible: true }).count(), 0);
    await openTalk(page);
    await card(page).waitFor();
  });

  test("só o arquivo chega, sem escrever nada", async () => {
    const { page } = pc;
    answer("Resuma este documento.", { text: "É um contrato curto." });
    await choose(page, PDF);
    await page.getByRole("list", { name: "Arquivos para enviar" }).getByText("2 páginas").waitFor();
    await page.getByRole("button", { name: "Enviar", exact: true }).click();
    await reply(page, "É um contrato curto.").waitFor();
  });

  test("um Word e uma planilha anexam-se com o tipo certo", async () => {
    const { page } = pc;
    const waiting = page.getByRole("list", { name: "Arquivos para enviar" });
    const files = await Promise.all((["word", "excel"] as const).map(async (format) => {
      const made = await makeFile({ format, title: "x", source: "| O que | Valor |\n|---|---|\n| Renda | 750 € |" });
      assert.ok(made.ok);
      return { name: format === "word" ? "carta.docx" : "contas.xlsx", mimeType: "", buffer: Buffer.from(made.bytes) };
    }));
    await choose(page, ...files);
    await waiting.getByText("Word", { exact: true }).waitFor();
    await waiting.getByText("Planilha", { exact: true }).waitFor();
    await shot(page, "pc-word-excel");
    for (const { name } of files) await waiting.getByRole("button", { name: `Tirar ${name}` }).click();
  });

  test("o que não dá para ler explica-se, e tira-se", async () => {
    const { page } = pc;
    const waiting = page.getByRole("list", { name: "Arquivos para enviar" });
    await choose(page, { name: "contas.zip", mimeType: "application/zip", buffer: Buffer.from("PK") }, { name: "velho.doc", mimeType: "application/msword", buffer: Buffer.from("d0cf11e0a1b11ae1", "hex") }, { name: "torto.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 nada") },
      { name: "torta.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nada") });
    for (const text of ["Só consigo ler PDF, Word, Excel e fotos.", "Este formato do Office é antigo.", "Ele pode estar danificado.", "Envie em JPEG ou PNG."]) await waiting.getByText(text).waitFor();
    assert.ok(await page.getByRole("button", { name: "Enviar", exact: true }).isDisabled());
    await shot(page, "pc-anexo-recusado");
    for (const name of ["contas.zip", "velho.doc", "torto.pdf", "torta.jpg"]) await waiting.getByRole("button", { name: `Tirar ${name}` }).click();
    assert.equal(await waiting.count(), 0);
  });

  test("largar um arquivo na página anexa-o", async () => {
    const { page } = pc;
    const data = await page.evaluateHandle((text) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], "largado.pdf", { type: "application/pdf" }));
      return transfer;
    }, PDF.buffer.toString("base64"));
    await page.locator("main").dispatchEvent("drop", { dataTransfer: data });
    const waiting = page.getByRole("list", { name: "Arquivos para enviar" });
    await waiting.getByText("largado.pdf").waitFor();
    await waiting.getByText("2 páginas").waitFor();
    await waiting.getByRole("button", { name: "Tirar largado.pdf" }).click();
  });

  test("sem rede avisa, e volta sozinho com o que se passou entretanto", async () => {
    line.cut();
    await iphone.page.getByText("Sem conexão com o ASTRO").waitFor();
    await shot(iphone.page, "iphone-sem-rede");
    await idle(pc.page);
    await write(pc.page, answer("Chegou alguma coisa?", { text: "Chegou enquanto estavas fora." }));
    await reply(pc.page, "enquanto estavas fora").waitFor();
    line.restore();
    await reply(iphone.page, "enquanto estavas fora").waitFor();
  });

  test("um dispositivo retirado na VM perde o acesso", async () => {
    const devices = JSON.parse(await gw.cli("devices", "list", "--json")) as { paired: Array<{ deviceId: string }> };
    const id = await iphone.page.evaluate(() => new Promise<string>((ok) => {
      const open = indexedDB.open("astro", 1);
      open.onsuccess = () => {
        const get = open.result.transaction("device").objectStore("device").get("this");
        get.onsuccess = () => { open.result.close(); ok(get.result.deviceId); };
      };
    }));
    assert.ok(devices.paired.some((d) => d.deviceId === id));
    await gw.cli("devices", "remove", id);
    await iphone.page.getByRole("button", { name: "Pedir código" }).waitFor();
  });

  test("a página não fez pedidos para fora nem teve erros", () => {
    assert.deepEqual(pc.strays, []);
    assert.deepEqual(iphone.strays, []);
  });

  test("depois de uma atualização, a página recarrega sozinha, mas não com texto por enviar", async () => {
    const { page } = await visit(PC, address().replace(/\/astro\/$/, ""));
    await pair({ page, strays: [] });
    await openTalk(page);
    const box = page.getByLabel("Mensagem", { exact: true });
    await page.evaluate(() => { (window as any).antiga = true; });
    const old = () => page.evaluate(() => (window as any).antiga === true);
    await gw.restart();
    await page.waitForTimeout(6000);
    assert.equal(await old(), true, "a mesma versão não recarrega");

    let versions = 0;
    await page.route("**/astro/app.js", async (route) => {
      if (route.request().method() !== "HEAD") return route.continue();
      versions++;
      await route.fulfill({ status: 200, headers: { etag: '"nova"' } });
    });
    await box.fill("Ainda não acabei");
    await gw.restart();
    for (let i = 0; i < 150 && !versions; i++) await page.waitForTimeout(200);
    await page.waitForTimeout(5000);
    assert.equal(await old(), true, "não deita fora o que se estava a escrever");
    await box.fill("");
    await page.waitForFunction(() => !(window as any).antiga, undefined, { timeout: 10_000 });
    await box.waitFor();
  });
});
