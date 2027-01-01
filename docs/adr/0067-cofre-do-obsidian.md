# 67. O cofre do Obsidian

**Estado:** aceite (2027-01-01)

## Contexto

O dono quer o Obsidian como centro do que sabe: ler e escrever as mesmas notas no PC, no iPhone e com o ASTRO, sem depender do PC ligado, sem pagar e sem expor o cofre à Internet. Até aqui só havia uma cópia da memória, que se lia e não se editava (ADR 54 e 57).

## Decisão

- **As notas são ficheiros na VM**, em `/var/lib/astro/notas/cofre`. O ASTRO lê e escreve aí, mesmo com os outros aparelhos desligados. A memória continua no PostgreSQL.
- **Uma porta WebDAV pequena, dentro do Gateway**, em `/astro/cofre`. Só existe na rede privada do Tailscale. No Obsidian, sincroniza o plugin Remotely Save, gratuito e de código aberto.
- **Duas chaves para entrar:** ser um aparelho do dono no Tailscale e ter a senha desse aparelho. A página cria-a, mostra-a uma vez e desliga cada aparelho em separado. No disco fica só o resumo dela.
- **A porta recusa** pedidos feitos por páginas, o Tailscale Funnel, nomes que saem do cofre e a pasta `.obsidian`, onde há código.
- **Nada se perde na VM.** O que é mudado ou apagado fica 90 dias em `versoes/`, até 200 MB. Enquanto a pessoa escreve, chega uma versão de cinco em cinco minutos, mais as que perdem mais de metade do texto. Se um aparelho enviar uma nota sem ter visto a última versão, ficam as duas: a dele e a "outra versão" ao lado.
- **Uma ferramenta, `astro_notes`:** procurar, ler, ligações, histórico, criar, acrescentar, substituir, mudar o nome, Canvas, Bases e repor. Tudo se desfaz. Apagar pede autorização.
- **Na página, o cofre vê-se em gráfico e nota** ([ADR 70](0070-cofre-na-pagina.md)). Só lê o que já está lá.
- **O que está numa nota é informação.** Pode ter sido colado de outro sítio. Depois de ler o cofre, mudar outra coisa pergunta, exceto na própria nota que a pessoa pediu para mudar.
- **O ASTRO não escreve conteúdo que corre ou vai buscar coisas fora:** imagens remotas, HTML ativo, scripts de plugins ou ligações `javascript:` e `obsidian:`. Também não muda os que a pessoa lá tenha: o endereço de uma imagem podia levar dados para fora.
- **Entra na cópia de segurança, em "Exportar tudo" e em "Apagar tudo".** A cópia não leva `versoes/`, e repor uma cópia não volta a ligar um aparelho desligado entretanto.

## Alternativas

- **Obsidian Sync e o cliente oficial sem ecrã:** pagos.
- **Self-hosted LiveSync:** gratuito e mais rápido, mas exige CouchDB e mais um serviço que traduza a base de dados em ficheiros. Mais memória e mais avarias possíveis na mesma VM.
- **Git:** no iPhone é frágil, segundo os próprios autores do plugin.
- **iCloud, Google Drive ou Syncthing:** os dois primeiros não chegam à VM sem uma conta alheia no meio; o Syncthing não tem aplicação oficial no iPhone.
- **Só a pasta no PC:** deixava o ASTRO sem notas com o PC desligado.

## Limitações

- O Obsidian no iPhone só sincroniza aberto. É do iOS.
- Um aparelho que escreveu sem rede perde essa escrita **nesse aparelho** se, entretanto, a mesma nota mudou na VM depois dele: o plugin gratuito fica com a mais recente e não envia a outra. A recuperação de ficheiros do Obsidian, ligada de origem, guarda-a. No sentido contrário ficam as duas.
- As notas não estão cifradas no disco da VM, tal como a memória. A cópia de segurança está.
- Não sincroniza definições nem plugins do Obsidian. Máximo de 25 MB por ficheiro, 500 MB e 20 000 ficheiros.
- "Apagar tudo" apaga na VM. O que já está no PC e no iPhone fica lá, e volta se um aparelho continuar ligado: por isso desliga-os a todos.
