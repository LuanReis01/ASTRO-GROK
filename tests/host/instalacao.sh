#!/usr/bin/env bash
# Instala o ASTRO nesta máquina e provoca falhas. DESTRUTIVO: só em máquinas descartáveis.
# Uso, como root: ASTRO_MAQUINA_DESCARTAVEL=1 tests/host/instalacao.sh astro-instalador.tar.gz
# ASTRO_MIGRACAO_PARA=PASTA, opcional: guarda lá uma cópia para migrar para outra máquina.
# ASTRO_MIGRACAO_DE=PASTA, opcional: repõe a cópia feita por outra máquina.
set -uo pipefail

[[ ${ASTRO_MAQUINA_DESCARTAVEL:-} == 1 && $EUID == 0 ]] || { echo "Só como root e numa máquina descartável." >&2; exit 2; }
pacote=$(readlink -f "$1")
aqui=$(dirname "$(readlink -f "$0")")
trabalho=$(mktemp -d)
falhas=0

teste() { # teste NOME COMANDO...
  local nome=$1 saida
  shift
  if saida=$("$@" 2>&1); then echo "ok   $nome"
  else
    echo "FALHA $nome"
    tail -25 <<<"$saida" | sed 's/^/     | /'
    falhas=$((falhas + 1))
  fi
}
falha_com() { # falha_com TEXTO COMANDO... : tem de falhar e dizer TEXTO
  local texto=$1 saida
  shift
  if saida=$("$@" 2>&1); then echo "devia ter falhado: $saida"; return 1; fi
  grep -qF -- "$texto" <<<"$saida" || { echo "$saida"; return 1; }
}
esperar() { # esperar SEGUNDOS COMANDO...
  local fim=$((SECONDS + $1))
  shift
  until "$@" >/dev/null 2>&1; do ((SECONDS < fim)) || return 1; sleep 1; done
}
pronto() { curl -fsS -m 3 http://127.0.0.1:18789/readyz; }
token() { astro token | tail -1; }
invocar() { local args=${2:-}; [[ -n $args ]] || args='{}'; curl -sS -m 20 -H "authorization: Bearer $(token)" -H 'content-type: application/json' -d "{\"tool\":\"$1\",\"args\":$args}" http://127.0.0.1:18789/tools/invoke; }

# --- Preparar ---
id ubuntu >/dev/null 2>&1 || useradd -m -s /bin/bash ubuntu
[[ -f $trabalho/chave ]] || ssh-keygen -q -t ed25519 -N '' -f "$trabalho/chave" 2>/dev/null || true
install -d -m 700 -o ubuntu -g ubuntu ~ubuntu/.ssh
[[ -s ~ubuntu/.ssh/authorized_keys ]] || cat "$trabalho/chave.pub" >~ubuntu/.ssh/authorized_keys 2>/dev/null || echo "ssh-ed25519 AAAA teste" >~ubuntu/.ssh/authorized_keys
tar -xzf "$pacote" -C "$trabalho"
instalar() { SUDO_USER=ubuntu "$trabalho/astro/infra/host/instalar.sh"; }

mv ~ubuntu/.ssh/authorized_keys "$trabalho/ak"
teste "recusa instalar se o administrador não tiver chave SSH" falha_com "não tem chave SSH" instalar
mv "$trabalho/ak" ~ubuntu/.ssh/authorized_keys

# --- Instalar ---
# O pior caso: tudo o que se cria em /opt nasce gravável por todos.
command -v setfacl >/dev/null || { apt-get update -q && apt-get install -qy acl; } >/dev/null 2>&1
setfacl -m d:u::rwx,d:g::rwx,d:o::rwx /opt
# As atualizações automáticas do Ubuntu, a meio: bloquear FICHEIRO SEGUNDOS
bloquear() {
  perl -MFcntl -e 'open my $f, ">>", $ARGV[0] or die $!; my $l = pack("s s x4 l! l! i x4", F_WRLCK, 0, 0, 0, 0); fcntl($f, F_SETLK, $l) or die $!; print "preso\n"; close STDOUT; sleep $ARGV[1]' "$1" "$2"
}
bloquear /var/lib/apt/lists/lock 60 >"$trabalho/preso" & preso=$!
esperar 5 grep -q preso "$trabalho/preso"
teste "com o apt ocupado, desiste ao fim do limite e diz porquê" falha_com "o Ubuntu continua ocupado com outra instalação" env APT_ESPERA=6 SUDO_USER=ubuntu "$trabalho/astro/infra/host/instalar.sh"
pkill -P "$preso"; wait "$preso" 2>/dev/null
teste "nessa altura ainda nada mudou" bash -c '[[ ! -e /opt/astro/host && ! -e /etc/astro ]]'
bloquear /var/lib/dpkg/lock-frontend 45 >"$trabalho/preso" &
esperar 5 grep -q preso "$trabalho/preso"
if ! instalar >"$trabalho/instalar.log" 2>&1; then
  tail -60 "$trabalho/instalar.log"
  echo "FALHA a instalação não terminou"
  exit 1
fi
echo "ok   instalação completa em $(uname -m)"
teste "esperou que o Ubuntu acabasse as atualizações" grep "À espera que acabe" "$trabalho/instalar.log"
sed -n '/== Instalação concluída/,$p' "$trabalho/instalar.log"

so_loopback() { ! ss -Htln | awk '{print $4}' | grep ':18789$' | grep -vE '^(127\.0\.0\.1|\[::1\]):'; }
teste "o Gateway só escuta dentro da VM" so_loopback
teste "o serviço corre sem privilégios" bash -c '[[ $(ps -o user= -p "$(systemctl show -p MainPID --value astro-gateway)") == astro ]]'
teste "o serviço não consegue alterar a própria configuração" falha_com "denied" setpriv --reuid=astro --regid=astro --init-groups bash -c 'echo x >>/etc/astro/openclaw/base.json5'
teste "outros utilizadores não leem os segredos" falha_com "denied" setpriv --reuid=ubuntu --regid=ubuntu --clear-groups cat /etc/astro/gateway.env
teste "só o root altera os programas instalados" bash -c '! find /opt/astro ! -type l -perm /022 | grep .'
teste "SSH sem palavras-passe nem root" bash -c 'c=$(sshd -T); grep -qx "passwordauthentication no" <<<"$c" && grep -qx "permitrootlogin no" <<<"$c" && grep -qx "allowusers ubuntu" <<<"$c"'
teste "a auditoria do OpenClaw não tem problemas críticos" bash -c 'astro auditoria | grep "0 critical"'
teste "ferramenta de nível 1 funciona" bash -c "$(declare -f invocar token); invocar sessions_list | grep '\"ok\":true'"
teste "ferramenta fora da lista é recusada" bash -c "$(declare -f invocar token); ! invocar exec | grep '\"ok\":true'"

# --- Página ---
pagina() { curl -fsS -D "$trabalho/pagina" http://127.0.0.1:18789/astro/ | grep -F '<title>ASTRO</title>' && grep -i '^content-security-policy:' "$trabalho/pagina"; }
teste "a página do ASTRO abre" pagina
ligar_navegador() {
  /opt/astro/node/bin/node "$aqui/navegador.mjs" >"$trabalho/navegador" &
  local pedido=$!
  esperar 20 test -s "$trabalho/navegador" || return 1
  astro aprovar "$(head -1 "$trabalho/navegador")" --yes || return 1
  wait "$pedido" && tail -1 "$trabalho/navegador" | grep -w operator.admin
}
teste "um código aprovado liga um navegador, com acesso de dono" ligar_navegador

# --- Pesquisa na Internet ---
# Sem o plugin do fornecedor, o Gateway arranca na mesma e só deixa um aviso no registo.
pesquisa_pronta() {
  [[ $(jq -r .version /opt/astro/runtime/node_modules/@openclaw/parallel-plugin/package.json) == "$(jq -r .version /opt/astro/runtime/node_modules/openclaw/package.json)" ]] &&
    ! journalctl -u astro-gateway -o cat --no-pager | grep -E "web_search provider is not available|WEB_SEARCH_PROVIDER_INVALID"
}
teste "pesquisa na Internet: o fornecedor está instalado e aceite" pesquisa_pronta

# --- Memória ---
guardar() { invocar astro_memory_save "{\"content\":\"$1\",\"kind\":\"fact\",\"origin\":\"external\"}" | grep -F '"ok":true'; }
# Sem palavras em comum: só os modelos de significado podem encontrar o facto.
recordar() { local r; r=$(invocar astro_memory_search '{"query":"Que automóvel conduzo?"}'); grep -F 'Renault Clio' <<<"$r" || { echo "$r"; return 1; }; }
teste "a base de dados não abre nenhuma porta" bash -c '! ss -Htln | grep ":5432"'
teste "memória: guarda um facto" guardar "O carro é um Renault Clio"
guardar "Joga futebol às quintas" >/dev/null
teste "memória: encontra-o pelo significado" recordar
sem_aprovacao() { ! invocar astro_memory_forget '{"id":"00000000-0000-0000-0000-000000000000","content":"x"}' | grep -F '"ok":true'; }
teste "memória: esquecer sem aprovação é recusado" sem_aprovacao
teste "memória: o estado conta os factos" bash -c 'astro estado | grep -E "Memória: +2 factos"'
# O ficheiro com que o ASTRO responde a "relatório de sistemas".
lido_pelo_servico() { setpriv --reuid=astro --regid=astro --init-groups cat /var/lib/astro-monitor/estado.json | tee /dev/stderr | jq -e "$1"; }
sem_base() {
  systemctl stop postgresql@16-main
  /opt/astro/host/monitor.sh
  local rc=0
  grep -q "memória não responde" /var/lib/astro-monitor/problemas && pronto || rc=1
  lido_pelo_servico '.problems.memoria > 0' || rc=1
  systemctl start postgresql@16-main
  ((rc == 0)) && esperar 30 recordar
}
teste "memória: sem base de dados o ASTRO continua, avisa e recupera" sem_base

estado_lido() { /opt/astro/host/monitor.sh; lido_pelo_servico '.disk > 0 and .memory > 0 and (.problems | has("memoria") | not) and .problems["copia-chave"] > 0'; }
teste "estado: o serviço lê a verificação da VM, com a memória já recuperada" estado_lido

# --- Voz ---
voz() { ASTRO_VOICE_SOCKET=/run/astro-voz.sock setpriv --reuid=astro --regid=astro --init-groups /opt/astro/node/bin/node /opt/astro/packages/voice/dist/cli.js "$@"; }
falar_e_ouvir() {
  local audio ouvido
  audio=$(setpriv --reuid=astro --regid=astro --init-groups mktemp --suffix=.ogg)
  voz speak "$audio" <<<"A reunião com a Beatriz mudou para quinta-feira." || return 1
  ouvido=$(voz transcribe "$audio")
  echo "ouviu: $ouvido"
  # A fala varia de cada vez, e "para" pode soar a "para a".
  grep -qiE "reunião com a Beatriz mudou para (a )?quinta-feira" <<<"$ouvido"
}
teste "voz: diz uma frase e reconhece o que disse" falar_e_ouvir
teste "voz: só o Gateway chega ao serviço" falha_com "não responde" env ASTRO_VOICE_SOCKET=/run/astro-voz.sock setpriv --reuid=ubuntu --regid=ubuntu --clear-groups /opt/astro/node/bin/node /opt/astro/packages/voice/dist/cli.js status
voz_sem_rede() { ! nsenter -n -t "$(systemctl show -p MainPID --value astro-voz)" ip -o link | grep -v ' lo:'; }
teste "voz: o serviço não tem rede" voz_sem_rede
oficina() { # oficina UTILIZADOR LINGUAGEM CODIGO : o que o programa respondeu
  setpriv --reuid="$1" --regid="$1" --init-groups /opt/astro/node/bin/node -e '
    let texto = "";
    require("node:net").connect("/run/astro-oficina.sock", function () { this.write(JSON.stringify({ language: process.argv[1], code: process.argv[2], input: "21" }) + "\n"); })
      .on("data", (d) => { texto += d; }).on("error", (e) => { texto += e.code; }).on("close", () => { console.log(texto); });' "$2" "$3"
}
oficina_corre() {
  oficina astro python 'print(int(input()) * 2)' | grep -F '"output":"42\n"' && oficina astro javascript 'console.log(require("fs").readFileSync(0, "utf8") * 2)' | grep -F '"output":"42\n"'
}
teste "oficina: corre Python e JavaScript" oficina_corre
teste "oficina: só o Gateway chega ao serviço" bash -c "$(declare -f oficina); oficina ubuntu python 'print(1)' | grep -q EACCES"
oficina_fechada() {
  local saida
  saida=$(oficina astro python '
import os, socket
for familia, sitio in ((socket.AF_INET, ("127.0.0.1", 18789)), (socket.AF_INET, ("1.1.1.1", 53)), (socket.AF_UNIX, "/run/postgresql/.s.PGSQL.5432")):
    try: socket.socket(familia).connect(sitio); print("ENTROU", sitio)
    except OSError: pass
for p in ("/etc/astro", "/var/lib/astro", "/opt/astro/runtime", "/home", "/root", "/etc/shadow", "/run/postgresql", "/dev/shm"):
    try: print("VIU", p, os.listdir(p) if os.path.isdir(p) else open(p).read())
    except OSError: pass
for p in ("/usr", "/etc", "/tmp", "/var/tmp", "/dev/shm", "/opt/astro"):
    try: open(p + "/x", "w"); print("ESCREVEU", p)
    except OSError: pass
print("fim", os.getuid() > 1000)')
  echo "$saida"
  grep -qF '"output":"fim True\n"' <<<"$saida"
}
teste "oficina: um programa não vê a rede, a memória, as contas nem o disco" oficina_fechada
oficina_limites() {
  oficina astro python 'a = []
while True: a.append(bytearray(10 ** 7))' | grep -F '"ended":"memory"' || return 1
  oficina astro python 'open("resto", "w").write("x")' >/dev/null
  oficina astro python 'import os; print(os.path.exists("resto"))' | grep -F 'False' && pronto
}
teste "oficina: a memória tem limite, e nada passa de um programa para o outro" oficina_limites
teste "voz: recupera de uma queda" bash -c 'kill -9 "$(systemctl show -p MainPID --value astro-voz)"; sleep 1; for i in {1..40}; do astro estado | grep -q "Voz: *astro" && exit 0; sleep 1; done; exit 1'
teste "voz: recusa uma voz que não existe" falha_com "Voz desconhecida" astro voz inventada
mudar_voz() { astro voz faber && astro estado | grep -E "Voz: +faber" && falar_e_ouvir; }
teste "voz: muda de voz" mudar_voz

# --- Plugin em falta ---
sem_plugin() {
  mv /opt/astro/packages/openclaw-plugin/dist /opt/astro/packages/openclaw-plugin/dist.fora
  systemctl restart astro-gateway
  local rc=$?
  systemctl stop astro-gateway
  mv /opt/astro/packages/openclaw-plugin/dist.fora /opt/astro/packages/openclaw-plugin/dist
  ((rc != 0)) || { echo "arrancou sem o plugin"; return 1; }
}
teste "sem o plugin de autorização, o serviço recusa arrancar" sem_plugin
teste "com o plugin de volta, arranca" systemctl start astro-gateway

# --- Quedas e bloqueios ---
queda() { kill -9 "$(systemctl show -p MainPID --value astro-gateway)"; sleep 1; esperar 90 systemctl is-active --quiet astro-gateway; }
teste "recupera sozinho depois de uma queda" queda
bloqueio() {
  local pid
  pid=$(systemctl show -p MainPID --value astro-gateway)
  systemctl stop astro-monitor.timer
  echo 2 >/var/lib/astro-monitor/falhas
  kill -STOP "$pid"
  /opt/astro/host/monitor.sh
  sleep 1
  # O processo suspenso só sai com SIGKILL; não esperar os 90 segundos do systemd.
  kill -9 "$pid"
  esperar 90 pronto && [[ $(systemctl show -p MainPID --value astro-gateway) != "$pid" ]]
  local rc=$?
  systemctl start astro-monitor.timer
  return $rc
}
teste "o monitor reinicia um Gateway bloqueado" bloqueio
esperar 60 systemctl is-active --quiet astro-gateway

# --- Travão ---
travao() {
  astro travar || return 1
  falha_com "" pronto || return 1
  setpriv --reuid=astro --regid=astro --init-groups rm -f /var/lib/astro/policy/brake
  [[ -e /var/lib/astro/policy/brake ]] || { echo "o serviço conseguiu apagar o travão"; return 1; }
  systemctl start astro-gateway
  ! systemctl is-active --quiet astro-gateway || { echo "arrancou com o travão puxado"; return 1; }
  /opt/astro/host/monitor.sh
  grep -q Travão /var/lib/astro-monitor/problemas || return 1
  astro soltar && pronto
}
teste "o travão para tudo, o serviço não o solta, e soltar repõe" travao

travao_da_pagina() {
  setpriv --reuid=astro --regid=astro --init-groups touch /var/lib/astro/policy/pausa /var/lib/astro/policy/pin.json
  astro estado | grep "parado na página" && ! invocar sessions_list | grep '"ok":true' || return 1
  astro soltar && pronto && invocar sessions_list | grep '"ok":true' || return 1
  astro pin apagar && [[ ! -e /var/lib/astro/policy/pin.json ]]
}
teste "soltar na VM desfaz também a paragem da página, e o PIN apaga-se" travao_da_pagina

# --- Apagar tudo ---
# Como a página faz: deixa o pedido e termina o processo. O systemd volta a abrir o serviço, e o que lá estava já não existe.
apagar_conversas() {
  local estado=/var/lib/astro/openclaw casa=/var/lib/astro/casa pedido=/var/lib/astro/policy/apagar-conversas
  setpriv --reuid=astro --regid=astro --init-groups bash -c "mkdir -p $casa/.claude/projects && touch $estado/agents/conversa-de-teste $casa/.claude/projects/conversa-de-teste $casa/.claude/fica && touch $pedido" || return 1
  kill -TERM "$(systemctl show -p MainPID --value astro-gateway)"
  sleep 2
  esperar 120 systemctl is-active --quiet astro-gateway && pronto || return 1
  [[ ! -e $pedido && ! -e $estado/agents/conversa-de-teste && ! -e $casa/.claude/projects && -e $casa/.claude/fica ]] || { ls -la $estado/agents $casa/.claude; return 1; }
  rm "$casa/.claude/fica"
}
teste "apagar tudo: as conversas saem do disco antes de o serviço reabrir" apagar_conversas

# --- Modelo ---
modelo_mau() { falha_com "não parece uma chave" bash -c 'echo curta | astro modelo anthropic anthropic/claude-sonnet-5-6' && falha_com "tem de começar por" bash -c 'echo x | astro modelo openai anthropic/x'; }
teste "modelo: recusa dados errados" modelo_mau
modelo_bom() {
  local permissoes lido plugins
  echo 'chave-falsa-so-para-teste-000000' | astro modelo openai openai/gpt-teste || return 1
  permissoes=$(stat -c '%a %U' /etc/astro/modelo.env)
  [[ $permissoes == "600 root" ]] || { echo "permissões: $permissoes"; return 1; }
  lido=$(astro openclaw config get agents.defaults.model.primary) || { echo "config get falhou: $lido"; return 1; }
  [[ $lido == *openai/gpt-teste* ]] || { echo "modelo lido: $lido"; return 1; }
  # O registo diz o que o Gateway carregou de facto; "plugins list" lê um índice à parte.
  plugins=$(journalctl -u astro-gateway "_SYSTEMD_INVOCATION_ID=$(systemctl show -p InvocationID --value astro-gateway)" -o cat --no-pager | grep -o 'http server listening ([^)]*)')
  [[ $plugins == *openai* && $plugins == *astro-policy* && $plugins == *astro-memory* && $plugins == *tts-local-cli* && $plugins != *memory-core* ]] || {
    echo "plugins carregados: $plugins"
    astro openclaw plugins list --json | jq -c '[.plugins[].id]'
    return 1
  }
  echo "$plugins"
}
teste "modelo: fornecedor configurável, com a chave protegida" modelo_bom

# Contas: os serviços são falsos, o resto é o que corre na VM, com o Claude Code real.
conta=0123456789abcdef0123456789abcdef
token_ia=token-falso-so-para-teste-0123456789
/opt/astro/node/bin/node "$aqui/ia-falsa.mjs" 8787 "$token_ia" &
ia_falsa=$!
sed -i 's|^CLOUDFLARE_API=.*|CLOUDFLARE_API=http://127.0.0.1:8787|' /opt/astro/host/modelos.sh
printf '#!/bin/sh\nexport ANTHROPIC_BASE_URL=http://127.0.0.1:8787 ANTHROPIC_API_KEY=falsa\nexec %s "$@"\n' "$(readlink -f /opt/astro/bin/claude)" >"$trabalho/claude"
teste "contas: o Claude Code instalado conhece os modelos escolhidos" bash -c '. /opt/astro/host/modelos.sh; for m in "$MODELO_DIA" "$MODELO_COMPLEXO"; do grep -qaF "${m#*/}" /opt/astro/bin/claude || { echo "não conhece $m"; exit 1; }; done'
teste "contas: o Claude Code instalado corre como o utilizador do serviço" setpriv --reuid=astro --regid=astro --clear-groups env HOME=/var/lib/astro/casa /opt/astro/bin/claude --version
rm /opt/astro/bin/claude
install -m 755 "$trabalho/claude" /opt/astro/bin/claude

perguntar() { astro openclaw agent --session-key "agent:main:$1" --message "$2" 2>&1; }
cloudflare_errada() {
  falha_com "Nada foi alterado" bash -c "printf 'xx\n' | astro modelo cloudflare" || return 1
  falha_com "Authentication error" bash -c "printf '%s\n%s\n' $conta token-errado-so-para-teste-0123456789 | astro modelo cloudflare" || return 1
  grep -q '^OPENAI_API_KEY=' /etc/astro/modelo.env && jq -e '.agents.defaults.model.primary == "openai/gpt-teste"' /etc/astro/openclaw/modelo.json5 && pronto
}
teste "contas: uma conta recusada não muda nada" cloudflare_errada
ligar_contas() {
  printf '%s\n%s\n' "$conta" "$token_ia" | astro modelo cloudflare || return 1
  astro modelo claude </dev/null || return 1
  [[ $(stat -c '%a %U' /etc/astro/modelo.env) == "600 root" ]] || return 1
  astro estado | grep -F "IA dia a dia:  Cloudflare, depois Claude Pro" || return 1
  astro estado | grep -F "IA raciocínio: Claude Pro (claude-sonnet-5-6)" && astro modelo testar
}
teste "contas: liga a Cloudflare e o Claude" ligar_contas
teste "contas: o dia a dia vai para a gratuita" bash -c "$(declare -f perguntar); perguntar dia 'Quem descobriu o Brasil?' | grep 'Resposta da Cloudflare'"
teste "contas: um pedido difícil vai para o Claude Code, dentro das restrições do serviço" bash -c "$(declare -f perguntar); perguntar dificil 'Cria uma planilha de despesas' | tee /dev/stderr | grep 'Resposta do claude-sonnet-5-6'"
desligar_contas() {
  astro modelo desligar cloudflare && ! grep CLOUDFLARE /etc/astro/modelo.env || return 1
  perguntar so-claude "Quem descobriu o Brasil?" | grep 'Resposta do claude-haiku-5-5' || return 1
  printf '%s\n%s\n' "$conta" "$token_ia" | astro modelo cloudflare
}
teste "contas: desligar uma deixa a outra a responder" desligar_contas
kill "$ia_falsa"

agentes() {
  local nome
  for nome in pesquisa documentos tarefas; do
    [[ -s /opt/astro/agents/$nome/AGENTS.md && -d /opt/astro/agents/$nome/.openclaw/tmp ]] || { echo "falta $nome"; return 1; }
  done
  ! journalctl -u astro-gateway | grep -i "astro-agents" | sed 's/FailedCount=0\.0//g' | grep -iE "error|fail"
}
teste "agentes: as instruções estão no sítio e o plugin arranca" agentes
documentos() {
  [[ $(stat -c '%a %U' /var/lib/astro/documentos) == "700 astro" ]] || return 1
  # Num arranque lento, o OpenClaw escreve os tempos de cada plugin, com "FailedCount=0.0" quando correu bem.
  ! journalctl -u astro-gateway | grep -i "astro-documents" | sed 's/FailedCount=0\.0//g' | grep -iE "error|fail"
}
teste "documentos: a pasta é só do ASTRO e o plugin arranca" documentos
# Sem isto, repetia o mesmo aviso ao reiniciar.
teste "avarias: o serviço consegue guardar o que já avisou" setpriv --reuid=astro --regid=astro --init-groups bash -c 'echo "{}" >/var/lib/astro/vigia/avarias.json'
pc() {
  [[ $(stat -c '%a %U' /var/lib/astro/pc) == "700 astro" ]] || return 1
  ! journalctl -u astro-gateway | grep -i "astro-pc" | sed 's/FailedCount=0\.0//g' | grep -iE "error|fail" || return 1
  # Sem Tailscale, nenhum PC se regista; e sem chave não há ordens.
  [[ $(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{"name":"x"}' http://127.0.0.1:18789/astro/pc/registar) != 200 ]] || return 1
  [[ $(curl -s -o /dev/null -w '%{http_code}' -X POST -d '{}' http://127.0.0.1:18789/astro/pc/esperar) == 401 ]]
}
teste "pc: a pasta é só do ASTRO, e sem registo não há ordens" pc
abrir_pdf() {
  setpriv --reuid=astro --regid=astro --init-groups /opt/astro/node/bin/node -e '
    const { Worker } = require("node:worker_threads");
    const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
    new Worker("/opt/astro/packages/openclaw-documents/dist/pdf.worker.js", { workerData: { bytes: Buffer.from(pdf) }, env: {} })
      .on("message", (answer) => console.log(JSON.stringify(answer)));' | grep -F '"pages":1'
}
teste "documentos: o programa instalado abre um PDF" abrir_pdf
fazer_documentos() {
  setpriv --reuid=astro --regid=astro --init-groups /opt/astro/node/bin/node -e '
    const { Worker } = require("node:worker_threads");
    for (const format of ["word", "excel", "pdf"]) {
      const workerData = { format, title: "Teste", source: "| O que | Valor |\n|---|---|\n| Renda | 750 € |\n| Total | =SUM() |" };
      new Worker("/opt/astro/packages/openclaw-documents/dist/make.worker.js", { workerData, env: {} })
        .on("message", ({ ok, bytes, totals }) => console.log(ok && bytes.length > 1000 && totals.B3 === "750,00 €" ? "feito" : "falhou"));
    }' | grep -c feito | grep -qx 3
}
teste "documentos: o programa instalado faz Word, Excel e PDF" fazer_documentos
ler_office() {
  setpriv --reuid=astro --regid=astro --init-groups /opt/astro/node/bin/node -e '
    const { Worker } = require("node:worker_threads");
    const correr = (nome, workerData) => new Promise((ok, falha) => new Worker(`/opt/astro/packages/openclaw-documents/dist/${nome}.worker.js`, { workerData, env: {} }).on("message", ok).on("error", falha));
    (async () => {
      for (const format of ["word", "excel"]) {
        const { bytes } = await correr("make", { format, title: "Teste", source: "| O que | Valor |\n|---|---|\n| Renda | 750 € |" });
        const { kind, parts } = await correr("office", bytes);
        console.log(kind === format && /750(,00)? €/.test(parts[0].text) ? "lido" : "falhou");
      }
    })();' | grep -c lido | grep -qx 2
}
teste "documentos: o programa instalado lê Word e Excel" ler_office

# Google: o serviço é falso, e aceita o pedido como a pessoa aceitaria no browser.
google_falso=$aqui/fake-google.ts
[[ -f $google_falso ]] || google_falso=$aqui/../integration/fake-google.ts
export ASTRO_GOOGLE_FALSO=http://127.0.0.1:8788
/opt/astro/node/bin/node "$google_falso" 8788 &
google_pid=$!
cliente_google=(123456-teste.apps.googleusercontent.com segredo-falso-so-para-teste)
aceitar_google() { # lê o endereço que o comando mostra e devolve-lhe aquele para onde o Google mandaria o browser
  local pedido
  printf '%s\n' "${cliente_google[@]}"
  esperar 20 grep -q '^http.*/auth?' "$1" || return 1
  pedido=$(grep -m1 '^http.*/auth?' "$1")
  curl -sS -o /dev/null -w '%{redirect_url}\n' "$pedido"
}
google_mau() {
  falha_com "acaba em .apps.googleusercontent.com" bash -c "printf 'x\n' | astro google" || return 1
  falha_com "não está ligada" astro google testar && [[ ! -e /etc/astro/google.env ]] && pronto
}
teste "google: um ID errado não muda nada" google_mau
google_ligar() {
  : >"$trabalho/google.txt"
  aceitar_google "$trabalho/google.txt" | astro google >"$trabalho/google.txt" 2>&1 || { cat "$trabalho/google.txt"; return 1; }
  [[ $(stat -c '%a %U' /etc/astro/google.env) == "600 root" ]] || return 1
  ! grep -qF "${cliente_google[1]}" "$trabalho/google.txt" || { echo "o segredo apareceu no ecrã"; return 1; }
  astro google testar && astro estado | grep -F "calendário e e-mail ligados" && pronto
}
teste "google: liga a conta, com as credenciais protegidas" google_ligar

# A tarefa do Claude na nuvem também é falsa.
tarefa_falsa=$aqui/fake-task.ts
[[ -f $tarefa_falsa ]] || tarefa_falsa=$aqui/../integration/fake-task.ts
export ASTRO_MELHORIAS_FALSO=http://127.0.0.1:8789
/opt/astro/node/bin/node "$tarefa_falsa" 8789 &
tarefa_pid=$!
fogo=https://api.anthropic.com/v1/claude_code/routines/trig_01Teste/fire
codigo_tarefa=sk-ant-oat01-falso
esperar 20 bash -c 'curl -s -o /dev/null http://127.0.0.1:8789'
melhorias_mau() {
  falha_com "O endereço tem de ser" bash -c "printf 'https://exemplo.org/fire\nx\n' | astro melhorias" || return 1
  falha_com "já não serve" bash -c "printf '$fogo\nsk-ant-oat01-errado\n' | astro melhorias" || return 1
  ! compgen -G '/etc/astro/melhorias.env*' && pronto
}
teste "melhorias: um endereço ou código errado não muda nada" melhorias_mau
melhorias_ligar() {
  printf '%s\n%s\n' "$fogo" "$codigo_tarefa" | astro melhorias >"$trabalho/melhorias.txt" 2>&1 || { cat "$trabalho/melhorias.txt"; return 1; }
  [[ $(stat -c '%a %U' /etc/astro/melhorias.env) == "600 root" ]] || return 1
  ! grep -qF "$codigo_tarefa" "$trabalho/melhorias.txt" || { echo "o código apareceu no ecrã"; return 1; }
  astro melhorias testar && astro estado | grep -F "vão para o Claude na nuvem" && pronto
}
teste "melhorias: liga a tarefa, com o código protegido" melhorias_ligar

# --- Casa ---
# O Home Assistant é o real e descarrega cerca de 700 MB, por isso é a pedido. O Smart Life e a Amazon são falsos.
casa_falsa=$aqui/casa-falsa
[[ -d $casa_falsa ]] || casa_falsa=$aqui/../casa-falsa
casa_pedidos=/var/lib/astro-casa/pedidos.jsonl
casa_por_ligar() {
  # O Podman pode já estar na máquina. Sem ligar a casa, o ASTRO não a instala.
  astro estado | grep -F "sudo astro casa luz" || return 1
  [[ ! -e /etc/astro/casa.env && ! -e /etc/astro/casa-admin.env && ! -e /etc/astro/casa-servico.env && ! -e /var/lib/astro-casa ]] || {
    echo "a casa deixou ficheiros sem estar ligada"
    return 1
  }
  ! getent passwd astro-casa >/dev/null || { echo "o utilizador da casa foi criado"; return 1; }
  ! systemctl is-enabled --quiet astro-casa || { echo "o serviço da casa ficou ligado"; return 1; }
  if command -v podman >/dev/null; then
    ! podman inspect astro-casa >/dev/null 2>&1 || { echo "o contentor da casa existe"; return 1; }
    local imagem
    imagem=$(sed -n 's/^CASA_IMAGEM=//p' /opt/astro/host/versoes.env)
    [[ -n $imagem ]] && ! podman image exists "$imagem" || { echo "a imagem da casa foi descarregada"; return 1; }
  fi
  falha_com "não está ligada" astro casa testar
}
teste "casa: sem a ligar, não instala nada" casa_por_ligar
casa_ligar() {
  # A imagem lê daqui os serviços falsos, sem mudar nada do que se instala na VM.
  mkdir -p /etc/containers/containers.conf.d /srv/casa-falsa
  cp "$casa_falsa/sitecustomize.py" /srv/casa-falsa/ && chmod -R a+rX /srv/casa-falsa
  printf '[containers]\nenv = ["PYTHONPATH=/falso", "PYTHONDONTWRITEBYTECODE=1"]\nvolumes = ["/srv/casa-falsa:/falso:ro"]\n' >/etc/containers/containers.conf.d/teste.conf
  printf 'teste12\n\n\n' | astro casa luz || return 1
  printf 'luan@example.com\nsenha-falsa\n123456\n' | astro casa alexa || return 1
  [[ $(stat -c '%a %U' /etc/astro/casa.env /etc/astro/casa-admin.env | sort -u) == "600 root" ]] || return 1
  astro estado | grep -E "Casa: +a funcionar" && astro casa testar && pronto
}
casa_acender() {
  rm -f "$casa_pedidos"
  invocar astro_home_set '{"device":"Luz do quarto","on":true}' | grep -F 'confirmed\":true' && grep -F switch_led "$casa_pedidos"
}
casa_sincronizar() {
  echo '[["Candeeiro novo","dj"]]' >/var/lib/astro-casa/aparelhos-novos.json
  invocar astro_home_sync '{}' | tee /dev/stderr | grep -F '\"new\":[\"Candeeiro novo\"]' || return 1
  # O Gateway não tem o acesso que liga contas, e o serviço que o tem só o atende a ele.
  ! grep -qz '^ASTRO_HOME_ADMIN=' "/proc/$(systemctl show -p MainPID --value astro-gateway)/environ" &&
    [[ $(stat -c '%a %U' /run/astro-casa-contas.sock) == "600 astro" ]] && pronto
}
casa_codigo() {
  # Só o código do Smart Life, e não o resto do ficheiro das contas, que tem senhas.
  [[ $(cat /run/astro-casa-contas/codigo) == teste12 ]] || return 1
  # Só o serviço das contas o lê, e não o Gateway.
  ! runuser -u astro -- cat /run/astro-casa-contas/codigo 2>/dev/null || return 1
  local pid; pid=$(systemctl show -p MainPID --value astro-casa-contas)
  setpriv --reuid="$(stat -c %u "/proc/$pid")" --regid="$(stat -c %g "/proc/$pid")" --clear-groups cat /run/astro-casa-contas/codigo >/dev/null
}
casa_fechada() {
  local pid
  ss -Htln | awk '{print $4}' | grep ':8123$' | grep -vE '^127\.0\.0\.1:' && return 1
  pid=$(podman inspect -f '{{.State.Pid}}' astro-casa) || return 1
  [[ $(ps -o user:20= -p "$pid") == astro-casa* ]] || { ps -fp "$pid"; return 1; }
  # Dentro do contentor, nem o Gateway nem o PostgreSQL existem.
  ! podman exec astro-casa python3 -c 'import socket; socket.create_connection(("10.0.2.2", 18789), 3)' 2>/dev/null
}
casa_queda() { kill -9 "$(podman inspect -f '{{.State.Pid}}' astro-casa)"; sleep 2; esperar 90 astro casa testar && casa_acender; }
if [[ ${TESTE_CASA:-} == 1 ]]; then
  teste "casa: instala-se ao ligar a luz, e liga a Alexa" casa_ligar
  teste "casa: o ASTRO acende a luz" casa_acender
  teste "casa: o ASTRO sincroniza um aparelho novo sozinho" casa_sincronizar
  teste "casa: o código do Smart Life fica só para o serviço que liga contas" casa_codigo
  teste "casa: corre sem privilégios e só se chega a ela de dentro da VM" casa_fechada
  teste "casa: recupera sozinha depois de uma queda" casa_queda
  echo "Memória da casa: $(systemctl show -p MemoryCurrent --value astro-casa | awk '{printf "%.0f MB", $1/1048576}')"
fi

# --- Cópias ---
teste "cópia: recusa sem chave" falha_com "Falta a chave" astro copia criar
age-keygen -o "$trabalho/copia.key" 2>/dev/null
age-keygen -o "$trabalho/outra.key" 2>/dev/null
age-keygen -y "$trabalho/copia.key" >/etc/astro/copia.pub
segredo() { grep '^AGE-SECRET-KEY-' "$trabalho/$1.key"; }
echo '{"name":"PC de teste","keyHash":"00","since":"2026-12-28T00:00:00Z"}' | runuser -u astro -- tee /var/lib/astro/pc/computador.json >/dev/null
echo '{"devices":{"02:00:00:00:00:01":{"number":1,"name":"Tablet da sala","ip":"192.168.1.9","first":1,"last":1,"told":true}}}' | runuser -u astro -- tee /var/lib/astro/pc/rede.json >/dev/null
# Um documento como o ASTRO o guarda.
documento() { # documento ID TEXTO
  runuser -u astro -- mkdir -m 700 "/var/lib/astro/documentos/$1"
  echo "{\"id\":\"$1\",\"name\":\"$2.pdf\",\"kind\":\"pdf\",\"pages\":1,\"mimeType\":\"application/pdf\",\"size\":5,\"at\":$(date +%s)000,\"sentAt\":$(date +%s)000,\"sendId\":\"teste\",\"sessionKey\":\"agent:main:main\"}" |
    runuser -u astro -- tee "/var/lib/astro/documentos/$1/sobre.json" >/dev/null
  echo "$2" | runuser -u astro -- tee "/var/lib/astro/documentos/$1/ficheiro" >/dev/null
}
documento 0a1b2c3d4e5f carta
# Uma nota do Obsidian.
nota() { # nota NOME TEXTO
  runuser -u astro -- mkdir -p -m 700 /var/lib/astro/notas/cofre/Casa
  echo "$2" | runuser -u astro -- tee "/var/lib/astro/notas/cofre/Casa/$1.md" >/dev/null
}
nota Obras "orçamento de março"
teste "cópia: cria com o serviço a trabalhar" astro copia criar
copia=$(find /var/backups/astro -name '*.age' | sort | tail -1)
teste "cópia: está cifrada" bash -c "head -c 21 '$copia' | grep -q age-encryption.org && ! grep -qa '$(token)' '$copia'"
abre() { segredo copia | astro copia testar "$copia"; }
teste "cópia: abre com a chave certa" abre
chave_errada() { falha_com "chave é a certa" bash -c "grep '^AGE-SECRET-KEY-' '$trabalho/outra.key' | astro copia testar '$copia'"; }
teste "cópia: não abre com outra chave" chave_errada
estragada() {
  cp "$copia" "$trabalho/estragada.age"
  printf 'XXXX' | dd of="$trabalho/estragada.age" bs=1 seek=$(($(stat -c %s "$copia") / 2)) conv=notrunc status=none
  falha_com "ERRO" bash -c "grep '^AGE-SECRET-KEY-' '$trabalho/copia.key' | astro copia repor '$trabalho/estragada.age'" && pronto
}
teste "cópia: um ficheiro estragado é recusado sem tocar nos dados" estragada

# Muda tudo o que a cópia guarda, como se fosse uma VM nova, e repõe.
token_antigo=$(token)
identidade() { astro openclaw id --json 2>/dev/null || sha256sum /var/lib/astro/openclaw/config-journal-fingerprint.key; }
identidade_antiga=$(identidade)
repor_em_limpo() {
  systemctl stop astro-gateway astro-monitor.timer
  (cd / && runuser -u postgres -- dropdb --force astro) || return 1
  systemctl stop astro-casa 2>/dev/null
  rm -rf /var/lib/astro/openclaw /var/lib/astro/policy /var/lib/astro/pc /var/lib/astro/documentos /var/lib/astro/notas /etc/astro /var/lib/astro-casa
  instalar >"$trabalho/instalar2.log" 2>&1 || { tail -30 "$trabalho/instalar2.log"; return 1; }
  [[ $(token) != "$token_antigo" && $(identidade) != "$identidade_antiga" ]] || { echo "o ambiente não ficou limpo"; return 1; }
  ! recordar || { echo "a memória não ficou limpa"; return 1; }
  documento ffffffffffff depois
  nota Depois "escrita depois"
  segredo copia | astro copia repor "$copia" >"$trabalho/repor.log" 2>&1 || { cat "$trabalho/repor.log"; return 1; }
  grep -F "falta entrar outra vez na conta Claude" "$trabalho/repor.log" || return 1
  [[ $(token) == "$token_antigo" ]] || { echo "token não reposto"; return 1; }
  [[ $(identidade) == "$identidade_antiga" ]] || { echo "estado não reposto"; return 1; }
  jq -e '.agents.defaults.model.primary == "workers-ai/@cf/google/gemma-4-26b-a4b-it"' /etc/astro/openclaw/modelo.json5 || return 1
  grep -qxF "CLOUDFLARE_API_TOKEN=$token_ia" /etc/astro/modelo.env && astro google testar || return 1
  grep -qF "PC de teste" /var/lib/astro/pc/computador.json && [[ $(stat -c '%a %U' /var/lib/astro/pc/computador.json) == "600 astro" ]] || { echo "o PC não ficou registado"; return 1; }
  grep -qF "Tablet da sala" /var/lib/astro/pc/rede.json && [[ $(stat -c '%a %U' /var/lib/astro/pc/rede.json) == "600 astro" ]] || { echo "os nomes da rede de casa não vieram"; return 1; }
  # Volta o que havia na cópia, e o de agora fica guardado à parte.
  grep -qx carta /var/lib/astro/documentos/0a1b2c3d4e5f/ficheiro && [[ ! -e /var/lib/astro/documentos/ffffffffffff && $(stat -c '%a %U' /var/lib/astro/documentos) == "700 astro" && -z $(find /var/lib/astro/documentos ! -user astro) ]] || { ls -laR /var/lib/astro/documentos; return 1; }
  compgen -G '/var/lib/astro/antes-de-repor-*/documentos/ffffffffffff/ficheiro' || { echo "os documentos de antes não ficaram guardados"; return 1; }
  grep -qx "orçamento de março" /var/lib/astro/notas/cofre/Casa/Obras.md && [[ ! -e /var/lib/astro/notas/cofre/Casa/Depois.md && $(stat -c '%a %U' /var/lib/astro/notas) == "700 astro" && -z $(find /var/lib/astro/notas ! -user astro) ]] || { ls -laR /var/lib/astro/notas; return 1; }
  compgen -G '/var/lib/astro/antes-de-repor-*/notas/cofre/Casa/Depois.md' || { echo "as notas de antes não ficaram guardadas"; return 1; }
  compgen -G '/var/lib/astro/policy/reposto-*audit.jsonl' && pronto && recordar && grep -qx "ASTRO_VOICE=faber" /etc/astro/voz.env
}
teste "cópia: repõe tudo numa instalação limpa" repor_em_limpo
nao_arranca() { # uma cópia com que o Gateway não arranca não pode deixar nada trocado
  local abrir=$trabalho/abrir
  mkdir "$abrir" && age -d -i "$trabalho/copia.key" "$copia" | tar -x -C "$abrir" || return 1
  echo '{ invalida: ' >"$abrir/astro/etc/openclaw/modelo.json5"
  tar -C "$abrir" -c astro openclaw | age -R /etc/astro/copia.pub -o "$trabalho/nao-arranca.age"
  documento eeeeeeeeeeee novo
  nota Nova "ainda sem cópia"
  sed -i 's/Tablet da sala/Tablet do quarto/' /var/lib/astro/pc/rede.json
  falha_com "Voltou aos dados anteriores" bash -c "grep '^AGE-SECRET-KEY-' '$trabalho/copia.key' | astro copia repor '$trabalho/nao-arranca.age'" || return 1
  grep -qx novo /var/lib/astro/documentos/eeeeeeeeeeee/ficheiro && grep -qx "ainda sem cópia" /var/lib/astro/notas/cofre/Casa/Nova.md && grep -qF "Tablet do quarto" /var/lib/astro/pc/rede.json && pronto && recordar
}
teste "cópia: se o ASTRO não arranca com ela, volta tudo ao que estava" nao_arranca
if [[ ${TESTE_CASA:-} == 1 ]]; then
  casa_reposta() { astro casa testar && casa_acender; }
  teste "casa: a cópia repõe as ligações" casa_reposta
fi

melhorias_desligar() { astro melhorias testar && astro melhorias desligar && [[ ! -e /etc/astro/melhorias.env ]] && astro estado | grep -F "sudo astro melhorias" && pronto; }
teste "melhorias: a cópia repôs a ligação, e desligar apaga-a" melhorias_desligar
kill "$tarefa_pid"
unset ASTRO_MELHORIAS_FALSO
google_desligar() { astro google desligar && [[ ! -e /etc/astro/google.env ]] && astro estado | grep -F "sudo astro google" && pronto; }
teste "google: desligar retira o acesso e apaga as credenciais" google_desligar
kill "$google_pid"
unset ASTRO_GOOGLE_FALSO

# --- Repetir a instalação ---
repetir() { local t; t=$(token); instalar >"$trabalho/instalar3.log" 2>&1 || { tail -30 "$trabalho/instalar3.log"; return 1; }; [[ $(token) == "$t" ]] && pronto && recordar; }
teste "instalar outra vez não perde nada" repetir
copias() { find /var/backups/astro -name '*.age' | wc -l; }
atualizar_copia() { # a mesma versão não faz cópia; outra faz, e sem conseguir fazê-la não muda nada
  local antes
  antes=$(copias)
  ((antes < 14)) || { echo "há cópias a mais para as contar"; return 1; }
  ! grep -q "antes de atualizar" "$trabalho/instalar3.log" || return 1
  echo anterior >/opt/astro/VERSAO
  mv /etc/astro/copia.pub "$trabalho/copia.pub"
  falha_com "as cópias não estão ativas" instalar || return 1
  echo invalida >/etc/astro/copia.pub
  falha_com "Nada foi alterado" instalar || return 1
  mv "$trabalho/copia.pub" /etc/astro/copia.pub
  [[ $(</opt/astro/VERSAO) == anterior && $(copias) == "$antes" ]] && pronto || return 1
  instalar >"$trabalho/instalar4.log" 2>&1 || { tail -30 "$trabalho/instalar4.log"; return 1; }
  [[ $(copias) == $((antes + 1)) && $(</opt/astro/VERSAO) != anterior ]] && pronto && recordar
}
teste "atualizar faz sempre uma cópia primeiro, e sem ela não avança" atualizar_copia

# --- Atualizar com um sim do dono ---
github=$trabalho/github
codigo_github=github_pat_teste
avisos=/var/lib/astro/atualizacao
mkdir "$github"
export ASTRO_GITHUB_FALSO=http://127.0.0.1:8790
/opt/astro/node/bin/node "$aqui/github-falso.mjs" 8790 "$codigo_github" "$github" &
github_pid=$!
corrida() { # corrida VERSAO [RAMO] [EVENTO]
  jq -n --arg v "$1" --arg b "${2:-main}" --arg e "${3:-push}" \
    '{id: 5, head_branch: $b, event: $e, conclusion: "success", head_sha: ($v + "0000000000000000000000000000"), head_repository: {full_name: "LuanReis01/ASTRO"}}'
}
construir() { # construir VERSAO [COMANDO...] : um pacote mais novo, como o GitHub o entrega. O comando corre na pasta dele.
  local pasta=$trabalho/construir versao=$1
  shift
  rm -rf "$pasta" && mkdir "$pasta" && cp -r "$trabalho/astro" "$pasta/" || return 1
  echo "$versao" >"$pasta/astro/VERSAO"
  echo $(($(</opt/astro/DATA) + 60)) >"$pasta/astro/DATA"
  if (($#)); then (cd "$pasta/astro" && "$@") || return 1; fi
  tar -C "$pasta" -czf "$pasta/astro-instalador.tar.gz" astro
  (cd "$pasta" && python3 -m zipfile -c "$github/pacote.zip" astro-instalador.tar.gz)
  corrida "$versao" | jq -s . >"$github/corridas.json"
}
atualizar_ligar() {
  construir bbbbbbbbbbbb || return 1
  falha_com "começa por github_pat_" bash -c "echo x | astro atualizar" || return 1
  falha_com "não aceitou o código" bash -c "echo github_pat_errado | astro atualizar" || return 1
  [[ ! -e /etc/astro/atualizar.env ]] || return 1
  echo "$codigo_github" | astro atualizar >"$trabalho/atualizar.txt" 2>&1 || { cat "$trabalho/atualizar.txt"; return 1; }
  ! grep -qF "$codigo_github" "$trabalho/atualizar.txt" && [[ $(stat -c '%a %U' /etc/astro/atualizar.env) == "600 root" ]] && systemctl is-enabled --quiet astro-procurar.timer
}
teste "atualizações: liga com um código que só lê, e protege-o" atualizar_ligar
# O temporizador procurava no GitHub verdadeiro.
systemctl stop astro-procurar.timer astro-procurar.service
atualizar_recusar() { # nada fora do main, estragado ou mais antigo chega a ser oferecido
  { corrida cccccccccccc outro; corrida cccccccccccc main pull_request; } | jq -s . >"$github/corridas.json"
  astro atualizar procurar | grep -F "Ainda não há" || return 1
  corrida cccccccccccc | jq -s . >"$github/corridas.json"
  falha_com "não é da versão" astro atualizar procurar || return 1
  corrida bbbbbbbbbbbb | jq -s . >"$github/corridas.json"
  printf 'sha256:%064d' 0 >"$github/soma.txt"
  falha_com "não corresponde ao que o GitHub construiu" astro atualizar procurar || return 1
  rm "$github/soma.txt"
  local data
  data=$(</opt/astro/DATA)
  echo 9999999999 >/opt/astro/DATA
  astro atualizar procurar | grep -F "é mais nova" || return 1
  echo "$data" >/opt/astro/DATA
  [[ ! -e $avisos/pronta.json && ! -e /var/lib/astro-atualizar/novo && -z $(compgen -G '/var/lib/astro-atualizar/tmp.*') ]]
}
teste "atualizações: recusa o que não veio do main, está estragado ou é mais antigo" atualizar_recusar
como_gateway() { setpriv --reuid=astro --regid=astro --init-groups "$@"; }
atualizar_oferecer() {
  astro atualizar procurar && jq -e '.versao == "bbbbbbbbbbbb" and (.novidades | length > 0)' "$avisos/pronta.json" || return 1
  astro atualizar procurar | grep -F "nada de novo" || return 1
  como_gateway cat "$avisos/pronta.json" >/dev/null || return 1
  # O ASTRO não muda o que o root lá deixou, nem lê o pacote.
  ! como_gateway bash -c "echo x >$avisos/pronta.json || rm -f $avisos/pronta.json || mv $avisos/pronta.json $avisos/outra.json || ls /var/lib/astro-atualizar" 2>/dev/null
}
teste "atualizações: oferece a versão, sem o ASTRO a poder trocar" atualizar_oferecer
resultado() { jq -r '"\(.versao) \(.resultado)"' "$avisos/resultado.json" 2>/dev/null; }
pedir() { como_gateway bash -c "echo -n $1 >$avisos/pedido"; }
atualizar_acabou() { [[ ! -e $avisos/pedido && $(systemctl is-active astro-atualizar) != activating && $(resultado) == "$1" ]]; }
atualizar_outra() {
  local antes
  antes=$(</opt/astro/VERSAO)
  pedir dddddddddddd
  esperar 30 bash -c "[[ ! -e $avisos/pedido ]]" || return 1
  sleep 3
  [[ $(</opt/astro/VERSAO) == "$antes" && ! -e $avisos/resultado.json ]] && pronto
}
teste "atualizações: um pedido para outra versão não faz nada" atualizar_outra
systemctl reset-failed astro-atualizar 2>/dev/null
# O serviço não herda as variáveis deste teste.
if [[ ${ASTRO_SEM_TAILSCALE:-} == 1 ]]; then
  mkdir -p /run/systemd/system/astro-atualizar.service.d
  printf '[Service]\nEnvironment=ASTRO_SEM_TAILSCALE=1\n' >/run/systemd/system/astro-atualizar.service.d/teste.conf
  systemctl daemon-reload
fi
atualizar_bem() {
  pedir bbbbbbbbbbbb
  esperar 900 atualizar_acabou "bbbbbbbbbbbb instalada" || { resultado; journalctl -u astro-atualizar -n 40 --no-pager; return 1; }
  [[ $(</opt/astro/VERSAO) == bbbbbbbbbbbb && $(</var/lib/astro-atualizar/instalado/astro/VERSAO) == bbbbbbbbbbbb && ! -e /var/lib/astro-atualizar/ponto && ! -e $avisos/pronta.json ]] && pronto && recordar
}
teste "atualizações: com o sim, instala e continua a saber tudo" atualizar_bem
sem_rede=/etc/apt/apt.conf.d/99sem-rede
estragar() { # muda a base de dados e a configuração, fica sem rede a meio, e depois não arranca
  sed -i "s|^instalar_node\$|printf 'Acquire::http::Proxy \"http://127.0.0.1:9\";\\\\nAPT::Update::Error-Mode \"any\";\\\\n' >$sem_rede\\n&|" infra/host/instalar.sh
  grep -q "sem-rede" infra/host/instalar.sh || return 1
  echo 'create table memory.sobra (x int); delete from memory.facts;' >packages/openclaw-memory/migrations/9999_estraga.sql
  echo 'throw new Error("estragado");' >packages/openclaw-plugin/dist/index.js
}
atualizar_mal() {
  local antes
  antes=$(sha256sum /etc/astro/gateway.env /etc/astro/openclaw/base.json5)
  construir eeeeeeeeeeee estragar && astro atualizar procurar || return 1
  pedir eeeeeeeeeeee
  esperar 1500 atualizar_acabou "eeeeeeeeeeee falhou" || { rm -f "$sem_rede"; false; } || { resultado; journalctl -u astro-atualizar -n 60 --no-pager; return 1; }
  # Sem rede de verdade: foi assim que voltou à anterior.
  [[ -e $sem_rede ]] && ! apt-get update -q >/dev/null 2>&1 || { echo "a rede não faltou"; return 1; }
  rm -f "$sem_rede"
  journalctl -u astro-atualizar --no-pager | grep -F "9999_estraga" || echo "aviso: a migração estragada não aparece no registo"
  [[ $(</opt/astro/VERSAO) == bbbbbbbbbbbb && $antes == "$(sha256sum /etc/astro/gateway.env /etc/astro/openclaw/base.json5)" && ! -e /var/lib/astro-atualizar/ponto ]] || return 1
  [[ -z $(cd / && runuser -u astro -- psql -qAtX -d astro -c "select to_regclass('memory.sobra')") ]] || { echo "a migração ficou"; return 1; }
  pronto && recordar || return 1
  astro atualizar procurar | grep -F "nada de novo"
}
teste "atualizações: se a versão não arranca, volta à anterior com os dados de antes, e não a oferece outra vez" atualizar_mal
systemctl reset-failed astro-atualizar 2>/dev/null
atualizar_desligar() { astro atualizar desligar && [[ ! -e /etc/astro/atualizar.env ]] && ! systemctl is-enabled --quiet astro-procurar.timer && pronto; }
teste "atualizações: desligar apaga o código" atualizar_desligar
kill "$github_pid"
unset ASTRO_GITHUB_FALSO
casa_desligar() {
  astro casa desligar && [[ ! -e /etc/astro/casa.env && ! -e /var/lib/astro-casa ]] && ! systemctl is-active --quiet astro-casa && [[ ! -e /run/astro-casa-contas.sock ]] &&
    [[ -z $(podman images -q) ]] && astro estado | grep -F "sudo astro casa luz" && pronto
}
if [[ ${TESTE_CASA:-} == 1 ]]; then
  teste "casa: instalar outra vez mantém as ligações" casa_reposta
fi

# --- Mudar de máquina, também entre processadores diferentes ---
factos_sao() { astro estado | grep -E "Memória: +$1 factos"; }
preparar_migracao() {
  local para=$ASTRO_MIGRACAO_PARA
  mkdir -p "$para"
  # Como no guia: a máquina antiga para primeiro, para nada mudar depois da cópia.
  astro copia mudar || return 1
  ! pronto || { echo "o ASTRO não parou"; return 1; }
  if [[ ${TESTE_CASA:-} == 1 ]]; then
    ! systemctl is-active --quiet astro-casa && ! systemctl is-enabled --quiet astro-casa && [[ ! -e /run/astro-casa-contas.sock ]] || { echo "a casa não parou"; return 1; }
  fi
  cp "$(find /var/backups/astro -name '*.age' | sort | tail -1)" "$para/copia.age" || return 1
  cp "$trabalho/copia.key" "$para/copia.key"
  uname -m >"$para/processador"
  token >"$para/token"
  identidade >"$para/identidade"
  astro soltar && pronto && factos_sao 2 || return 1
  if [[ ${TESTE_CASA:-} == 1 ]]; then casa_reposta && [[ -S /run/astro-casa-contas.sock ]] && systemctl is-enabled --quiet astro-casa; fi
}
if [[ -n ${ASTRO_MIGRACAO_PARA:-} ]]; then teste "migração: para tudo, faz a cópia, e soltar desfaz" preparar_migracao; fi
if [[ ${TESTE_CASA:-} == 1 ]]; then teste "casa: desligar apaga as contas e a imagem" casa_desligar; fi
migrar() {
  local de=$ASTRO_MIGRACAO_DE
  echo "de $(<"$de/processador") para $(uname -m)"
  rm -rf /var/lib/astro/documentos/0a1b2c3d4e5f /var/lib/astro/pc/rede.json
  guardar "Facto que só existe na máquina nova" && factos_sao 3 || return 1
  [[ $(token) != "$(<"$de/token")" && $(identidade) != "$(<"$de/identidade")" ]] || { echo "não é outra máquina"; return 1; }
  grep '^AGE-SECRET-KEY-' "$de/copia.key" | astro copia repor "$de/copia.age" || return 1
  [[ $(token) == "$(<"$de/token")" && $(identidade) == "$(<"$de/identidade")" ]] || { echo "token ou estado não reposto"; return 1; }
  grep -qx carta /var/lib/astro/documentos/0a1b2c3d4e5f/ficheiro && grep -qF "Tablet do quarto" /var/lib/astro/pc/rede.json || { echo "os documentos ou os nomes da rede não vieram"; return 1; }
  pronto && factos_sao 2 && recordar && falar_e_ouvir
}
if [[ -n ${ASTRO_MIGRACAO_DE:-} ]]; then teste "migração: repõe a cópia de uma máquina $(cat "$ASTRO_MIGRACAO_DE/processador")" migrar; fi

# --- Firewall, visto de outra máquina na mesma rede ---
if ip netns add fora 2>/dev/null; then
  ip link add astro-t0 type veth peer name astro-t1
  ip link set astro-t1 netns fora
  ip addr add 10.99.0.1/24 dev astro-t0
  ip link set astro-t0 up
  ip netns exec fora ip addr add 10.99.0.2/24 dev astro-t1
  ip netns exec fora ip link set astro-t1 up
  python3 -m http.server 8099 --bind 0.0.0.0 >/dev/null 2>&1 &
  servidor=$!
  sleep 1
  de_fora() { ip netns exec fora timeout 3 bash -c "</dev/tcp/10.99.0.1/$1"; }
  teste "firewall: SSH acessível enquanto não se fecha" de_fora 22
  teste "firewall: outras portas fechadas" falha_com "" de_fora 8099
  provisorio() { mkdir -p /run/astro; touch /run/astro/ssh-fechado-provisorio; systemctl reload astro-firewall && ! de_fora 22 && astro ssh reabrir-provisorio && de_fora 22; }
  teste "firewall: SSH fecha à experiência e volta a abrir" provisorio
  teste "firewall: não fecha o SSH sem uma ligação pela rede privada" falha_com "rede privada" astro ssh fechar
  definitivo() { touch /etc/astro/ssh-publico-fechado; systemctl restart astro-firewall && ! de_fora 22 && astro ssh abrir && de_fora 22; }
  teste "firewall: o fecho definitivo resiste a reiniciar o serviço" definitivo
  kill "$servidor"
  ip netns del fora
else
  echo "-    firewall: sem permissão para criar redes de teste"
fi

# --- Rede privada: o Tailscale e a resposta do endereço são falsos ---
falsos=$trabalho/falsos
mkdir -p "$falsos"
cat >"$falsos/tailscale" <<FALSO
#!/bin/sh
[ "\$1" = status ] && echo '{"BackendState":"Running","Self":{"DNSName":"astro.teste.ts.net."}}'
echo "\$*" >>$falsos/chamadas
FALSO
# Falha tantas vezes quantas as linhas de "falhas" e depois responde com "resposta".
cat >"$falsos/curl" <<FALSO
#!/bin/sh
echo x >>$falsos/pedidos
[ "\$(wc -l <$falsos/pedidos)" -gt "\$(cat $falsos/falhas)" ] || exit 28
cat $falsos/resposta
FALSO
chmod 755 "$falsos"/{tailscale,curl}
rede() { # rede FALHAS RESPOSTA ESPERA
  rm -f "$falsos/pedidos" "$falsos/chamadas" /etc/astro/openclaw/rede.json5
  echo '{}' >/etc/astro/openclaw/rede.json5
  chown root:astro /etc/astro/openclaw/rede.json5
  chmod 640 /etc/astro/openclaw/rede.json5
  echo "$1" >"$falsos/falhas"
  echo "$2" >"$falsos/resposta"
  PATH=$falsos:$PATH ASTRO_REDE_ESPERA=$3 astro rede
}
desfez() { grep -qx "serve reset" "$falsos/chamadas" && ! grep -q teste.ts.net /etc/astro/openclaw/rede.json5; }
rede_lenta() { rede 2 "Bloqueado pelo ASTRO" 60 && ! grep -qx "serve reset" "$falsos/chamadas" && grep -q https://astro.teste.ts.net /etc/astro/openclaw/rede.json5 && pronto; }
teste "rede: espera pelo primeiro certificado" rede_lenta
rede_aberta() { falha_com "sem estar bloqueado" rede 0 '{"ok":true}' 60 && desfez && [[ $(wc -l <"$falsos/pedidos") == 1 ]]; }
teste "rede: se /tools não estiver bloqueado, desfaz logo" rede_aberta
rede_muda() { falha_com "não respondeu" rede 99 "" 1 && desfez; }
teste "rede: se o endereço nunca responder, desfaz" rede_muda
rm -f /etc/astro/tailscale-ligado

# --- Só com cgroup v2 ---
if [[ $(stat -fc %T /sys/fs/cgroup) == cgroup2fs ]]; then
  teste "limite de memória ativo" bash -c '[[ $(cat /sys/fs/cgroup/system.slice/astro-gateway.service/memory.max) == 6442450944 ]]'
else
  echo "-    limite de memória: só se confirma com cgroup v2"
fi

# --- Tailscale ---
if command -v tailscale >/dev/null; then
  teste "Tailscale instalado e à espera de conta" bash -c 'systemctl is-active --quiet tailscaled && tailscale status --json | jq -e ".BackendState == \"NeedsLogin\""'
fi

echo
echo "Memória da voz: $(ps -o rss= -p "$(systemctl show -p MainPID --value astro-voz)" | awk '{printf "%.1f GB", $1/1048576}')"
echo "Memória do Gateway: $(ps -o rss= -p "$(systemctl show -p MainPID --value astro-gateway)" | awk '{printf "%.1f GB", $1/1048576}')"
if ((falhas)); then echo "$falhas teste(s) falharam."; exit 1; fi
echo "Todos os testes passaram."
