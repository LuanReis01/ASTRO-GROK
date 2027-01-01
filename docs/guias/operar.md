# Usar e recuperar o ASTRO na VM

`sudo astro ajuda` mostra todos os comandos. Todos correm **na VM**.

| Situação | O que fazer |
| --- | --- |
| Quero ver se está tudo bem | `sudo astro estado` |
| O ASTRO fez algo que não devia | Dizer ou escrever "ASTRO, para tudo", ou abrir **Conversas** na página e carregar em **Parar tudo**. Se a página não abrir: `sudo astro travar`. Fica parado, mesmo que a VM reinicie |
| Voltar a ligar | Na página, **Voltar a ligar** e o PIN. Se paraste com `travar`: `sudo astro soltar` |
| Autorizar o que ficou por responder | Na página, **Conversas**, **Segurança**, "Por autorizar". Cada pedido fica 7 dias |
| Rever o que ele sabe sobre mim | Na página, **Conversas**, **Memória**. Dá para corrigir, e para esquecer com o PIN |
| Ver o que há hoje | Na página, **Conversas**. No PC, a agenda, as tarefas e os avisos ficam por baixo do Eclipse. No iPhone, **Lista de conversas**, **Hoje** |
| Abrir a página já com o painel, e não só com o Eclipse | Na página, **Conversas**, em baixo na lista, **Abrir já com o painel**. Vale só para esse aparelho |
| Ver ou mudar tarefas e lembretes | Na página, **Conversas**, **Tarefas** |
| Acender uma luz ou correr uma rotina sem falar | Na página, **Conversas**, **Dispositivos** |
| Ver uma câmara do Smart Life | Na página, **Conversas**, **Dispositivos**, **Ver agora** |
| Ver o que avariou, o disco e a última cópia | Na página, **Conversas**, **Estado** |
| Esqueci o PIN | `sudo astro pin apagar`, e criar outro na página, em **Conversas**, **Segurança** |
| O Gateway não arranca | `sudo astro registos` e mostrar as mensagens no projeto |
| Conversar com o ASTRO | Abrir `https://NOME-DA-VM/astro/` com o Tailscale ligado. `sudo astro estado` mostra o endereço completo |
| Ligar um navegador novo | Abrir a página com o Tailscale ligado na tua conta. Se for de outra conta, clicar em **Pedir código** e correr na VM o comando que aparece |
| Falar com o ASTRO sem botões | Carregar uma vez em **Ligar a escuta**, na página, e dizer "ASTRO" e o pedido. Para o PC abrir sozinho à escuta, ver [este guia](../../infra/windows/ouvir-sempre.md) |
| Fazer o ASTRO reconhecer melhor a tua voz | Na página, **Conversas**, **Treinar a minha voz**. Lês 16 frases em voz alta, em cerca de 2 minutos, no aparelho e com o microfone que usas mais. Vale para todos os aparelhos ([como funciona](../adr/0019-treinar-a-voz.md)) |
| Falar com ele no iPhone | Com a página aberta e o ecrã aceso, funciona como no PC. Um atalho dos Atalhos Vocais pode abrir `https://NOME-DA-VM/astro/?ouvir`, que começa logo a ouvir o pedido. Só com o iPhone desbloqueado |
| Receber lembretes no PC com a página fechada | Na página, em **Conversas**, em baixo na lista, clicar em **Receber avisos aqui** e autorizar. Chega logo um aviso de teste |
| Receber lembretes no iPhone | No **Safari** (o Brave não o permite), **Partilhar > Adicionar ao ecrã principal**, com **Abrir como app web** ligado. Abrir o ASTRO pelo ícone e tocar em **Receber avisos aqui** |
| Deixar o ASTRO ver o ecrã do PC | Seguir [este guia](../../infra/windows/ver-ecra.md), uma vez. Depois basta dizer "olha para o meu ecrã" |
| Pedir uma investigação | "Pesquisa a fundo qual é o melhor aspirador até 200 euros", ou mandar um link e perguntar. Um agente lê as páginas e o ASTRO resume, com os links. Costuma demorar menos de um minuto |
| Analisar documentos longos ou comparar vários | Enviar os PDFs na página e pedir: "compara estes dois contratos". Um agente lê tudo e o ASTRO resume, com as páginas |
| Entregar um trabalho com várias partes | "Prepara-me um dossiê sobre mudar para um carro elétrico: preços, contas a cinco anos e o que me compensa. Tens meia hora." Trabalha sozinho enquanto conversam, e o resultado aparece na conversa. Em **Tarefas**, na página, vê-se o que já fez, e pode pausar-se, acabar já ou parar |
| Pensar melhor numa decisão importante | "Quero um crítico, um defensor e um juiz: vendo o carro e ando só de transportes?" Dois agentes defendem lados opostos sem se verem, e um terceiro decide |
| Planear algo com muitos passos | "Planeia a minha mudança para dia 30 de janeiro". Os passos ficam na lista de tarefas, com prazos |
| Ensinar uma maneira de fazer | "Aprende como quero os dossiês de compra: três opções, custo por ano, e nunca lojas sem devolução." Depois basta "faz um dossiê de compra de uma máquina de lavar". Vê-se em **Memória**, na página |
| Ler a memória no PC | Na página, **Memória**, **Ligar a cópia no PC**. Aparece a pasta `Memória do ASTRO` na tua pasta de utilizador. No Obsidian: **Abrir pasta como cofre**, e o gráfico mostra as memórias ligadas por assunto |
| Preparar o PC com uma frase | "Cria o modo trabalho: abre o Word à esquerda e o Chrome à direita, e põe o volume a 20." Autoriza-se uma vez, com o PC ligado. Depois basta "ASTRO, modo trabalho" |
| Ver o que se liga a quê na memória | Na página, **Memória**, **Mapa**. Tocar num ponto mostra as memórias ligadas a ele |
| Ver o cofre das notas | Na página, **Conversas**, **Notas**. O gráfico junta as notas e as memórias ligadas; tocar num ponto abre o texto. Dá para arrastar e aproximar. Para ligar o Obsidian do PC ou do iPhone: **Memória**, **Notas no Obsidian** |
| Levar ou apagar tudo | Na página, **Memória**, no fim: **Exportar tudo** e **Apagar tudo…** (pede o PIN) |
| Usar a lista de tarefas | "Põe na lista comprar tinta", "o que tenho para fazer?", "já comprei a tinta". As de hoje entram no resumo da manhã. Para tocar a uma hora certa, pedir um lembrete |
| Ligar o Google Calendar e o Gmail | Seguir [este guia](../../infra/google/ligar.md), uma vez |
| O ASTRO diz que o Google recusou a ligação | `sudo astro google testar` diz porquê. Mudar a palavra-passe do Google retira o acesso: correr `sudo astro google` outra vez |
| Tirar ao ASTRO o acesso ao Google | `sudo astro google desligar` |
| Passar as melhorias aprovadas ao Claude, que as constrói | Seguir [este guia](../../infra/melhorias/ligar.md), uma vez |
| O ASTRO diz que não conseguiu entregar uma melhoria | `sudo astro melhorias testar` diz porquê. Depois, dizer-lhe "aprova de novo a 1" |
| Deixar de as entregar | `sudo astro melhorias desligar` |
| Ligar a luz e a Alexa | Seguir [este guia](../../infra/casa/ligar.md), uma vez |
| Juntar um aparelho novo | Juntá-lo no Smart Life e dizer ao ASTRO: "Sincroniza os aparelhos" |
| A luz ou a Alexa deixaram de responder ao ASTRO | `sudo astro casa testar` diz qual falha e o que correr |
| Tirar ao ASTRO a luz e a Alexa | `sudo astro casa desligar` |
| Perdi um dispositivo | Primeiro, retirá-lo em https://login.tailscale.com/admin/machines (**... > Remove**), senão volta a entrar sozinho. Depois, `sudo astro dispositivos` e `sudo astro openclaw devices remove ID` |
| Ligar a aplicação do OpenClaw no telemóvel | `sudo astro telemovel`, ler o código na aplicação e escolher o acesso **Full**. Depois, `sudo astro dispositivos` e `sudo astro aprovar ID` |
| Mudar a voz do ASTRO | `sudo astro voz faber`. A voz própria é a `astro`. As outras são `cadu`, `faber`, `jeff` e `dii` |
| Confirmar que uma cópia abre | `sudo astro copia testar /var/backups/astro/FICHEIRO` |
| Passar para outra VM, ou guardar o ASTRO porque a VM vai acabar | [Mudar para outra VM](#mudar-para-outra-vm) e [Guardar o ASTRO até haver uma VM](#guardar-o-astro-até-haver-uma-vm) |
| Voltar aos dados de uma cópia | `sudo astro copia repor /var/backups/astro/FICHEIRO` |
| O Tailscale falhou e não consigo entrar | Consola da Oracle, na página da VM: **Console connection > Launch Cloud Shell connection**. Entrar com `ubuntu` e a palavra-passe do guia, e correr `sudo astro ssh abrir` |

## O que acontece sozinho

- **Queda:** o serviço volta em segundos e nunca desiste de tentar.
- **Bloqueio:** se o Gateway deixar de responder 3 minutos, é reiniciado.
- **Plugin de autorização em falta:** o serviço recusa arrancar.
- **Base de dados da memória em baixo:** o ASTRO continua a conversar, sem se lembrar de nada, e avisa.
- **Serviço de voz em baixo:** volta sozinho. Entretanto o ASTRO funciona por texto, e avisa.
- **IA gratuita esgotada:** responde a seguinte da lista e, no fim, o Claude Pro.
- **Claude Pro no limite:** o ASTRO avisa e não troca sozinho para um modelo mais fraco. Espera, ou escreve "usa o gratuito".
- **Contas com vários números, contar letras e "está errado":** vão para o Claude Pro, até 30 por dia. Depois disso, ou se o Pro recusar, responde a IA gratuita. O relatório de sistemas diz quantas já foram.
- **Trabalho em segundo plano (pesquisas e trabalhos longos):** para quando a janela de 5 horas do Claude Pro chega a 75% ou a semana a 90%, para sobrar para as tuas perguntas. Continua sozinho quando a janela recomeça. O relatório de sistemas e a página, em **Estado**, dizem quanto está usado e se está em pausa.
- **Correções de segurança do Ubuntu:** todos os dias. Se for preciso reiniciar, é às 04:30.
- **Cópia cifrada:** todos os dias às 03:30. Ficam as 14 mais recentes.
- **Avisos:** o ASTRO avisa os dispositivos onde carregaste em "Receber avisos aqui", entre as 8h e as 22h, quando algo está avariado há 5 minutos e quando volta. Também aparecem em `sudo astro estado` e quando entras por SSH. Se o próprio ASTRO parar, não consegue avisar: para isso, escolhe um serviço e indica-o com `sudo astro alertas`.
- **"ASTRO, o que você fez enquanto eu dormia?"** (ou hoje, ou ontem): conta o que mudou, enviou e avisou. Também está na página, em **Estado**.
- **"ASTRO, relatório de sistemas":** diz na hora como estão a memória, a voz, a casa, o disco, as cópias e o PC, mesmo que nenhuma IA responda.

A monitorização corre dentro da VM. Se a VM inteira parar, não chega nenhum aviso.

## Mudar para outra VM

Para passar, por exemplo, de uma VM temporária para a definitiva. As duas podem ter processadores diferentes (x86_64 e ARM64). O endereço do ASTRO fica igual, e por isso o PC e o iPhone não deviam precisar de códigos novos.

Uma VM temporária é apagada com tudo o que tem dentro. Enquanto a usares, copia as cópias de segurança para o PC todas as semanas ([passo 4 do guia](instalar-na-vm.md#4-ativar-as-cópias-de-segurança)). Se a VM nova não aparecer a tempo, segue [Guardar o ASTRO até haver uma VM](#guardar-o-astro-até-haver-uma-vm).

**O que não vai na cópia:** a entrada na conta Claude, o PIN e os pedidos por autorizar. Responde primeiro aos pedidos, em **Conversas**, **Segurança**.

### Na VM antiga

1. Corre o instalador mais recente. Usa o mesmo ficheiro na VM nova, para as duas terem a mesma versão.
2. Na VM nova, faz só o passo 1 do [guia de instalação](instalar-na-vm.md), pelo endereço público dela. Assim o ASTRO fica menos tempo parado.
3. Na VM antiga, faz a última cópia:

   ```bash
   sudo astro copia mudar
   ```

   O comando para o ASTRO e a ligação à luz e à Alexa, faz a cópia e mostra o nome do ficheiro e a soma. A partir daqui o ASTRO não responde até ao fim da mudança. As duas VMs nunca devem estar a trabalhar ao mesmo tempo.

4. **No PC**, troca `FICHEIRO` pelo nome que apareceu:

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\ASTRO-copias" | Out-Null
   scp -i "$HOME\.ssh\astro_oci" "ubuntu@astro:/var/backups/astro/FICHEIRO" "$HOME\ASTRO-copias\"
   (Get-FileHash "$HOME\ASTRO-copias\FICHEIRO").Hash
   ```

   As letras e os números têm de ser os da soma que a VM mostrou. Maiúsculas ou minúsculas não contam.

5. Na [lista de máquinas do Tailscale](https://login.tailscale.com/admin/machines), no menu **...** da máquina `astro`, escolhe **Edit machine name** e muda-o para `astro-antigo`. Se a VM antiga já não existir, escolhe antes **Remove**. Sem isto, a nova fica com outro endereço e é preciso ligar todos os aparelhos outra vez.

### Na VM nova

1. **No PC**, troca `FICHEIRO` pelo nome da cópia e `IP_DA_VM_NOVA` pelo endereço público:

   ```powershell
   scp -i "$HOME\.ssh\astro_oci" "$HOME\ASTRO-copias\FICHEIRO" ubuntu@IP_DA_VM_NOVA:
   ssh -i "$HOME\.ssh\astro_oci" ubuntu@IP_DA_VM_NOVA
   ```

2. **Na VM nova**, repõe a cópia, com a chave das cópias, e volta a entrar na conta Claude:

   ```bash
   sudo astro copia repor ~/FICHEIRO
   sudo astro modelo claude
   sudo astro modelo testar
   ```

3. Liga-a à rede privada:

   ```bash
   sudo astro rede
   ```

   O endereço no fim tem de ser o mesmo de antes. Se aparecer um aviso de que já há outra máquina chamada astro, para aqui e mostra-o no projeto.

4. Na lista de máquinas do Tailscale, na máquina `astro`, escolhe **Disable key expiry**.
5. **No PC**, corre `ssh-keygen -R astro`. Sem isto, o SSH recusa a ligação, porque a máquina com esse nome mudou.
6. Abre a página do ASTRO no PC e no iPhone e pergunta-lhe uma coisa que ele já soubesse. Em **Conversas**, **Segurança**, cria o PIN outra vez.
7. **Na VM nova**, corre `sudo astro estado` e, se tiveres a casa ligada, `sudo astro casa testar`.
8. **Na VM nova**, fecha a porta SSH pública ([passo 3 do guia](instalar-na-vm.md#3-fechar-a-porta-ssh-pública)). Inclui a palavra-passe da consola de emergência, que é própria de cada VM.
9. Apaga o ficheiro da cópia que ficou na pasta do utilizador: `rm ~/FICHEIRO`.

**Para voltar atrás:** `sudo astro copia mudar` na nova, trocar os nomes no Tailscale e `sudo astro soltar` na antiga, a que chegas com `ubuntu@astro-antigo`. O que tiveres dito ao ASTRO na nova fica só nela e na cópia que esse comando fez.

Apaga a VM antiga só depois de uns dias sem problemas.

## Guardar o ASTRO até haver uma VM

Para quando a VM vai acabar e ainda não há outra. O ASTRO para, mas nada se perde: volta igual quando houver uma VM, mesmo com outro processador.

São precisas **três coisas**, todas fora da VM. Falta uma, e o ASTRO não volta:

| O quê | Onde |
| --- | --- |
| A última cópia, `astro-....tar.age` | PC, e uma segunda cópia noutro sítio teu, por exemplo uma pen. Está cifrada |
| O instalador **da mesma versão** da cópia, `astro-instalador.tar.gz` | Ao lado da cópia. Um mais novo pode recusá-la |
| A chave das cópias, `AGE-SECRET-KEY-...` | Só no teu gestor de palavras-passe, nunca ao lado da cópia |

1. **Semanas antes**, confirma na VM que a chave que guardaste abre as cópias. É a única das três que não se consegue refazer depois:

   ```bash
   sudo astro copia listar
   sudo astro copia testar /var/backups/astro/FICHEIRO
   ```

   Tem de acabar em `A cópia abre e as bases de dados estão íntegras`. Se a chave não servir, cria outra com `sudo astro copia chave`, faz uma cópia nova e repete.

2. **Uns dias antes de a VM acabar**, segue os passos 3 e 4 de [Na VM antiga](#na-vm-antiga). Testa essa cópia com `sudo astro copia testar`, como acima, antes de a VM desaparecer.
3. Se ainda sobrarem dias, `sudo astro soltar` volta a ligar o ASTRO. No último dia, repete o passo 2: só fica guardado o que existia na última cópia.
4. Guarda o instalador na mesma pasta, e copia os dois ficheiros para o segundo sítio.

Os lembretes que passaram enquanto esteve parado aparecem uma vez, quando ele voltar, com a data para que eram.

**Quando houver VM:** instala com esse instalador (passo 1 do [guia](instalar-na-vm.md)), retira a máquina `astro` antiga no Tailscale (passo 5 de [Na VM antiga](#na-vm-antiga)) e segue [Na VM nova](#na-vm-nova). Só depois de tudo funcionar é que se corre um instalador mais recente.

Se a VM antiga desaparecer sem aviso, é o mesmo, com a cópia mais recente que houver no PC.

## Atualizar

Com as [atualizações ligadas](../../infra/melhorias/atualizar.md), o ASTRO avisa quando há uma versão nova e instala-a com o teu sim. À mão continua a ser assim:

Correr o instalador novo por cima do antigo. Se o Ubuntu estiver a instalar atualizações sozinho, o instalador espera até 15 minutos. Antes de mudar qualquer coisa, ele faz uma cópia de segurança. Se a versão nova falhar, correr o instalador anterior e repor essa cópia. Se a versão instalada estiver tão avariada que a cópia não se consiga fazer, `sudo ASTRO_SEM_COPIA=1 ./astro/infra/host/instalar.sh` avança sem ela.

Para mudar a versão do OpenClaw no repositório, alterar juntos `package.json`, `packages/openclaw-plugin/package.json`, `packages/openclaw-memory/package.json`, `packages/openclaw-agenda/package.json`, `packages/openclaw-screen/package.json`, `packages/openclaw-pc/package.json`, `packages/openclaw-documents/package.json`, `packages/openclaw-google/package.json`, `packages/openclaw-agents/package.json`, `packages/openclaw-home/package.json`, `packages/openclaw-improvements/package.json`, `packages/openclaw-web/package.json`, `packages/openclaw-models/package.json` e `infra/host/runtime/`, que inclui o plugin da pesquisa na Internet. Um teste confirma que coincidem. Correr também `pnpm test:integration:web`, porque a ligação por código usa uma parte do OpenClaw que não está documentada.
