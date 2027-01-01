<#
O agente do ASTRO neste PC. Liga-se ao ASTRO pela rede privada, espera por pedidos e só faz o que está em
autorizado.json, na sua pasta. Não abre portas, não precisa de administrador e não corre comandos vindos de fora.

  .\astro-pc.ps1 -Instalar -Endereco https://astro.exemplo.ts.net/astro/
  .\astro-pc.ps1 -Autorizar      Escolhe numa janela as aplicações que o ASTRO pode abrir e fechar
  .\astro-pc.ps1 -RedeDeCasa     Diz ao ASTRO que a rede onde o PC está agora é a de casa, a única que ele vê
  .\astro-pc.ps1 -VerIlha        Mostra, durante uns segundos, a ilha que aparece no topo do ecrã quando se fala com o ASTRO
  .\astro-pc.ps1 -VerJanela      Mostra a janela flutuante, que não tira o foco
  .\astro-pc.ps1 -Remover
Guia: infra/windows/pc/agir-no-pc.md
#>
[CmdletBinding(DefaultParameterSetName = 'Correr')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Instalar')][switch]$Instalar,
  [Parameter(Mandatory, ParameterSetName = 'Instalar')][string]$Endereco,
  [Parameter(Mandatory, ParameterSetName = 'Autorizar')][switch]$Autorizar,
  [Parameter(Mandatory, ParameterSetName = 'RedeDeCasa')][switch]$RedeDeCasa,
  [Parameter(Mandatory, ParameterSetName = 'Remover')][switch]$Remover,
  [Parameter(Mandatory, ParameterSetName = 'VerIlha')][switch]$VerIlha,
  [Parameter(Mandatory, ParameterSetName = 'VerJanela')][switch]$VerJanela,
  # Uma pasta onde guardar o desenho de cada estado.
  [Parameter(ParameterSetName = 'VerIlha')][string]$Imagens,
  [string]$Base = $(
    $raiz = @([Environment]::GetFolderPath('LocalApplicationData'), $env:LOCALAPPDATA, $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'AppData\Local' }), [IO.Path]::GetTempPath()) | Where-Object { $_ } | Select-Object -First 1
    Join-Path $raiz (Join-Path 'ASTRO' 'pc')
  ),
  [string]$Arranque = [Environment]::GetFolderPath('Startup'),
  # Regista e deixa tudo pronto, sem o arranque automático e sem abrir o agente.
  [Parameter(ParameterSetName = 'Instalar')][switch]$SoRegistar,
  # Responde aqui, em vez de abrir uma janela.
  [Parameter(ParameterSetName = 'RedeDeCasa')][switch]$SemJanela
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$NoWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
$FicheiroLista = Join-Path $Base 'autorizado.json'
$Acesso = Join-Path $Base 'acesso.xml'
$Registo = Join-Path $Base 'registo.txt'
$Tarefas = Join-Path $Base 'tarefas'
$Atalho = if ($Arranque) { Join-Path $Arranque 'ASTRO no PC.lnk' }
$Utf8 = New-Object Text.UTF8Encoding $false
$Barra = [string][IO.Path]::DirectorySeparatorChar

$ABRIR = 'pdf', 'txt', 'md', 'csv', 'log', 'rtf', 'doc', 'docx', 'odt', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'tif', 'tiff',
  'mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus', 'mp4', 'mkv', 'mov', 'avi', 'webm', 'srt', 'epub'
$LER = 'txt', 'md', 'csv', 'log', 'json', 'xml', 'srt', 'ini', 'yaml', 'yml'
$ESCREVER = 'txt', 'md', 'csv'
# Vão e vêm inteiros, aos pedaços. Nenhum destes formatos leva macros.
$DOCUMENTOS = 'pdf', 'docx', 'xlsx', 'jpg', 'jpeg', 'png'
$MAX_DOCUMENTO = 20MB
$PEDACO = 480KB
$Chegada = Join-Path $Base 'a-chegar'
# A cópia da memória fica à parte das pastas pessoais, que o OneDrive costuma levar para a nuvem.
$Perfil = @([Environment]::GetFolderPath('UserProfile'), $env:USERPROFILE, $HOME) | Where-Object { $_ } | Select-Object -First 1
$PastaCopia = Join-Path $(if ($Perfil) { $Perfil } else { $Base }) 'Memória do ASTRO'
$SUBPASTAS_COPIA = 'Memórias', 'Assuntos', 'Projetos', 'Procedimentos', 'Pesquisas'
$MARCA_COPIA = '<!-- ASTRO: '
$MAX_TEXTO = 20000
$MAX_TAREFA_S = 120

function Write-Registo([string]$Texto) {
  if ((Test-Path -LiteralPath $Registo) -and (Get-Item -LiteralPath $Registo).Length -gt 1MB) { Move-Item -LiteralPath $Registo "$Registo.antigo" -Force }
  $linha = ($Texto -replace '[\x00-\x1f]', ' ')
  [IO.File]::AppendAllText($Registo, "$((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))  $linha$([Environment]::NewLine)", $Utf8)
}

function Get-Simples([string]$Nome) {
  ($Nome.Normalize([Text.NormalizationForm]::FormD) -replace '\p{M}', '').Trim().ToLowerInvariant()
}

function Get-Campo($Objeto, [string]$Nome) {
  if ($null -ne $Objeto -and $Objeto.PSObject.Properties[$Nome]) { $Objeto.$Nome }
}

# --- O que está autorizado ----------------------------------------------------

function Read-Autorizado {
  $lido = [IO.File]::ReadAllText($FicheiroLista, $Utf8) | ConvertFrom-Json
  $dentro = [IO.Path]::GetFullPath($Base).TrimEnd($Barra) + $Barra
  foreach ($pasta in @($lido.pastas)) {
    $raiz = [IO.Path]::GetFullPath($pasta.caminho).TrimEnd($Barra) + $Barra
    # Quem escreve aqui muda o que está autorizado.
    if ($dentro.StartsWith($raiz, [StringComparison]::OrdinalIgnoreCase) -or $raiz.StartsWith($dentro, [StringComparison]::OrdinalIgnoreCase)) {
      throw "A pasta $($pasta.nome) não pode ser autorizada: contém o próprio agente."
    }
  }
  $lido
}

function Find-Nome($Entradas, [string]$Nome) {
  $querido = Get-Simples $Nome
  $todas = @($Entradas | Where-Object { $_ })
  foreach ($uma in $todas) { if ((@($uma.nome) + @(Get-Campo $uma 'tambem') | Where-Object { $_ } | ForEach-Object { Get-Simples $_ }) -contains $querido) { return $uma } }
  # "Steam" chega para "Steam (beta)", mas só se não houver dúvida.
  if ($querido.Length -ge 3) {
    $parecidas = @($todas | Where-Object { (Get-Simples $_.nome).Contains($querido) })
    if ($parecidas.Count -eq 1) { return $parecidas[0] }
  }
}

# Um caminho começa pelo nome de uma pasta autorizada e nunca sai dela, nem por um atalho do sistema de ficheiros.
function Resolve-Caminho([string]$Pedido, [switch]$TemDeExistir) {
  $partes = @(($Pedido -replace '\\', '/').Trim('/') -split '/')
  $pasta = $null
  foreach ($uma in @((Read-Autorizado).pastas)) {
    if ((@($uma.nome) + @(Get-Campo $uma 'tambem') | Where-Object { $_ } | ForEach-Object { Get-Simples $_ }) -contains (Get-Simples $partes[0])) { $pasta = $uma; break }
  }
  if (-not $pasta) { throw "O caminho tem de começar por uma pasta autorizada: $(@((Read-Autorizado).pastas | ForEach-Object { $_.nome }) -join ', ')." }
  $agora = [IO.Path]::GetFullPath($pasta.caminho)
  $resto = @($partes | Select-Object -Skip 1)
  foreach ($parte in $resto) {
    if ($parte -match '^\s*$|^\.+$|[<>:"|?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)') { throw 'Esse caminho não é válido.' }
    $agora = Join-Path $agora $parte
    if (Test-Path -LiteralPath $agora) {
      if ((Get-Item -LiteralPath $agora -Force).LinkType -in 'SymbolicLink', 'Junction') { throw 'Esse caminho é uma ligação para outro sítio, e não a sigo.' }
    }
  }
  if ($TemDeExistir -and -not (Test-Path -LiteralPath $agora)) { throw "Não existe: $Pedido" }
  [pscustomobject]@{ Completo = $agora; Mostrado = (@($pasta.nome) + $resto) -join '/'; Raiz = $resto.Count -eq 0 }
}

function Get-Extensao([string]$Caminho) { [IO.Path]::GetExtension($Caminho).TrimStart('.').ToLowerInvariant() }

function Assert-Extensao([string]$Caminho, [string[]]$Aceites, [string]$Para) {
  if ($Aceites -notcontains (Get-Extensao $Caminho)) { throw "Não posso $Para esse tipo de arquivo. Aceito: $($Aceites -join ', ')." }
}

# --- Windows ------------------------------------------------------------------

function Initialize-Janelas {
  if ('Astro.Janelas' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
namespace Astro {
  public class Janela { public IntPtr Hwnd; public string Titulo; public string Processo; public string AppId; }
  public static class Janelas {
    delegate bool Cada(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumWindows(Cada c, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, Cada c, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
    [DllImport("user32.dll")] public static extern bool LockWorkStation();
    [DllImport("powrprof.dll")] public static extern bool SetSuspendState(bool hibernar, bool forcar, bool semAcordar);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int n);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int GetApplicationUserModelId(IntPtr p, ref uint n, StringBuilder s);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int n);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool GetWindowPlacement(IntPtr h, ref Lugar l);
    [DllImport("user32.dll")] static extern bool SetWindowPlacement(IntPtr h, ref Lugar l);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Caixa r);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr z, int x, int y, int l, int a, uint f);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    delegate bool CadaMonitor(IntPtr m, IntPtr dc, IntPtr r, IntPtr l);
    [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr r, CadaMonitor c, IntPtr l);
    [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref InfoMonitor i);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmCaixa(IntPtr h, int a, out Caixa v, int n);
    [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr h, ref Guid id, out IPropriedades p);
    [DllImport("ole32.dll")] static extern int PropVariantClear(ref Valor v);
    [StructLayout(LayoutKind.Sequential)] public struct Caixa { public int E, C, D, B; }
    [StructLayout(LayoutKind.Sequential)] public struct Lugar { public int n; public int f; public int mostra; public int mx, my, Mx, My; public Caixa normal; }
    /// Como uma janela estava antes de se mexer nela.
    public class Antes { internal IntPtr H; internal Lugar Lugar; public bool Minimizada; internal bool Cheia; internal Caixa Onde; }
    [StructLayout(LayoutKind.Sequential)] struct InfoMonitor { public int n; public Caixa tudo; public Caixa util; public uint f; }
    [StructLayout(LayoutKind.Sequential)] struct Chave { public Guid id; public uint n; }
    [StructLayout(LayoutKind.Sequential)] struct Valor { public ushort tipo; public ushort a, b, c; public IntPtr p; public IntPtr q; }
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropriedades { int GetCount(out uint n); int GetAt(uint i, out Chave c); int GetValue(ref Chave c, out Valor v); }
    class Monitor { public IntPtr H; public Caixa Util; public bool Principal; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Operacao { public IntPtr hwnd; public uint func; public string de; public string para; public ushort flags; public bool parou; public IntPtr nomes; public string titulo; }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperation(ref Operacao o);

    static string AppDe(uint pid) {
      IntPtr p = OpenProcess(0x1000, false, pid);
      if (p == IntPtr.Zero) return null;
      try { uint n = 512; var s = new StringBuilder(512); return GetApplicationUserModelId(p, ref n, s) == 0 ? s.ToString() : null; }
      finally { CloseHandle(p); }
    }
    /// Minimizada, uma aplicação da Store sai da moldura, e só a própria janela ainda diz de quem é.
    static string AppDaJanela(IntPtr h) {
      IPropriedades p; Guid id = typeof(IPropriedades).GUID;
      if (SHGetPropertyStoreForWindow(h, ref id, out p) != 0) return null;
      var chave = new Chave { id = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), n = 5 };
      Valor v;
      if (p.GetValue(ref chave, out v) != 0) return null;
      try { return v.tipo == 31 ? Marshal.PtrToStringUni(v.p) : null; } finally { PropVariantClear(ref v); }
    }
    static List<Monitor> Monitores() {
      var todos = new List<Monitor>();
      EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, dc, r, l) => {
        var i = new InfoMonitor(); i.n = Marshal.SizeOf(typeof(InfoMonitor));
        if (GetMonitorInfo(m, ref i)) todos.Add(new Monitor { H = m, Util = i.util, Principal = (i.f & 1) != 0 });
        return true;
      }, IntPtr.Zero);
      // O principal é o 1. Os outros contam-se da esquerda para a direita.
      todos.Sort((a, b) => a.Principal != b.Principal ? (a.Principal ? -1 : 1) : a.Util.E != b.Util.E ? a.Util.E.CompareTo(b.Util.E) : a.Util.C.CompareTo(b.Util.C));
      return todos;
    }
    static int MonitorDe(List<Monitor> todos, IntPtr h) { IntPtr m = MonitorFromWindow(h, 2); return Math.Max(0, todos.FindIndex(x => x.H == m)); }
    static Caixa Visivel(IntPtr h) { Caixa c; if (DwmCaixa(h, 9, out c, 16) != 0) GetWindowRect(h, out c); return c; }
    static bool Ate(Func<bool> pronto) {
      for (int i = 0; i < 20; i++) { if (pronto()) return true; Thread.Sleep(100); }
      return false;
    }
    static bool Perto(Caixa a, Caixa b) { return Math.Abs(a.E - b.E) <= 8 && Math.Abs(a.C - b.C) <= 8 && Math.Abs(a.D - b.D) <= 8 && Math.Abs(a.B - b.B) <= 8; }
    /// O Windows junta a cada janela uma margem invisível. Desconta-se, para que metade seja mesmo metade.
    static bool Por(IntPtr h, Caixa onde) {
      // À segunda vez, a janela já se adaptou à escala do monitor novo.
      for (int i = 0; i < 2; i++) {
        Caixa fora, dentro = Visivel(h); GetWindowRect(h, out fora);
        int x = onde.E - (dentro.E - fora.E), y = onde.C - (dentro.C - fora.C);
        SetWindowPos(h, IntPtr.Zero, x, y, onde.D + (fora.D - dentro.D) - x, onde.B + (fora.B - dentro.B) - y, 0x0014);
        Thread.Sleep(150);
      }
      return Ate(() => Perto(Visivel(h), onde));
    }
    static bool Normal(IntPtr h) {
      if (!IsIconic(h) && !IsZoomed(h)) return true;
      ShowWindowAsync(h, 9);
      if (!Ate(() => !IsIconic(h))) return false;
      if (IsZoomed(h)) ShowWindowAsync(h, 9);
      return Ate(() => !IsZoomed(h));
    }
    public static Antes Guardar(IntPtr h) {
      IntPtr antes = SetThreadDpiAwarenessContext(new IntPtr(-4));
      try {
        var a = new Antes { H = h, Minimizada = IsIconic(h), Cheia = IsZoomed(h), Onde = Visivel(h) };
        a.Lugar.n = Marshal.SizeOf(typeof(Lugar));
        GetWindowPlacement(h, ref a.Lugar);
        return a;
      } finally { SetThreadDpiAwarenessContext(antes); }
    }
    /// Põe a janela como estava e confirma. Falso se já foi fechada ou se não deixa.
    public static bool Repor(Antes a) {
      if (!IsWindow(a.H)) return false;
      IntPtr antes = SetThreadDpiAwarenessContext(new IntPtr(-4));
      try {
        // Uma janela encostada a um lado só diz ao Windows o tamanho que tinha antes disso: essa vai pelo sítio onde se via.
        if (!a.Minimizada && !a.Cheia) return Normal(a.H) && Por(a.H, a.Onde);
        // Cheia noutro monitor, só volta ao seu se antes deixar de estar cheia.
        if (a.Cheia && !Normal(a.H)) return false;
        var l = a.Lugar;
        l.f |= 4; l.mostra = a.Minimizada ? 6 : 3;
        SetWindowPlacement(a.H, ref l);
        return Ate(() => a.Minimizada ? IsIconic(a.H) : IsZoomed(a.H));
      } finally { SetThreadDpiAwarenessContext(antes); }
    }
    public static bool Minimizada(IntPtr h) { return IsIconic(h); }
    public static IntPtr DaFrente() { return GetForegroundWindow(); }
    public static int QuantosMonitores() { return Monitores().Count; }
    /// Muda a janela e confirma no Windows que mudou. `monitor` conta a partir de 1; 0 é o seguinte.
    public static bool Mexer(IntPtr h, string como, int monitor) {
      // Em pontos verdadeiros, mesmo com monitores de escalas diferentes.
      IntPtr antes = SetThreadDpiAwarenessContext(new IntPtr(-4));
      try {
        if (como == "minimize") { ShowWindowAsync(h, 6); return Ate(() => IsIconic(h)); }
        if (como == "maximize") { ShowWindowAsync(h, 3); return Ate(() => IsZoomed(h)); }
        if (como == "restore") return Normal(h);
        if (como == "front") {
          if (IsIconic(h)) { ShowWindowAsync(h, 9); Ate(() => !IsIconic(h)); }
          // O Windows só deixa passar à frente quem acabou de receber uma tecla.
          keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
          SetForegroundWindow(h);
          return Ate(() => GetForegroundWindow() == h);
        }
        var todos = Monitores();
        bool cheia = IsZoomed(h);
        if (!Normal(h)) return false;
        int agora = MonitorDe(todos, h);
        if (como == "left" || como == "right") {
          var u = todos[agora].Util; int meio = u.E + (u.D - u.E) / 2;
          if (como == "left") u.D = meio; else u.E = meio;
          return Por(h, u);
        }
        if (como != "monitor") throw new ArgumentException(como);
        int novo = monitor == 0 ? (agora + 1) % todos.Count : monitor - 1;
        if (novo != agora) {
          var u = todos[novo].Util; var v = Visivel(h);
          int l = Math.Min(v.D - v.E, u.D - u.E), a = Math.Min(v.B - v.C, u.B - u.C);
          var onde = new Caixa { E = u.E + (u.D - u.E - l) / 2, C = u.C + (u.B - u.C - a) / 2 };
          onde.D = onde.E + l; onde.B = onde.C + a;
          Por(h, onde);
        }
        if (cheia) { ShowWindowAsync(h, 3); Ate(() => IsZoomed(h)); }
        return Ate(() => MonitorDe(todos, h) == novo);
      } finally { SetThreadDpiAwarenessContext(antes); }
    }
    public static List<Janela> Listar() {
      var todas = new List<Janela>();
      EnumWindows((h, l) => {
        int oculta;
        if (!IsWindowVisible(h) || (DwmGetWindowAttribute(h, 14, out oculta, 4) == 0 && oculta != 0)) return true;
        var t = new StringBuilder(512);
        if (GetWindowText(h, t, 512) == 0) return true;
        uint pid; GetWindowThreadProcessId(h, out pid);
        try {
          string nome = Process.GetProcessById((int)pid).ProcessName;
          if (nome == "ApplicationFrameHost") {
            // As aplicações da Store vivem dentro de uma moldura de outro processo.
            uint dono = pid;
            EnumChildWindows(h, (c, m) => { uint q; GetWindowThreadProcessId(c, out q); if (q != pid) { dono = q; return false; } return true; }, IntPtr.Zero);
            pid = dono; nome = Process.GetProcessById((int)pid).ProcessName;
          }
          string app = nome == "ApplicationFrameHost" ? AppDaJanela(h) : AppDe(pid);
          todas.Add(new Janela { Hwnd = h, Titulo = t.ToString(), Processo = nome, AppId = app });
        } catch (ArgumentException) { }
        return true;
      }, IntPtr.Zero);
      return todas;
    }
    public static bool Pertence(uint pid, string processo, string app) {
      try { if (!String.IsNullOrEmpty(processo) && String.Equals(Process.GetProcessById((int)pid).ProcessName, processo, StringComparison.OrdinalIgnoreCase)) return true; }
      catch (ArgumentException) { return false; }
      return !String.IsNullOrEmpty(app) && app == AppDe(pid);
    }
    /// Pede à janela que feche, como o X: a aplicação ainda pode perguntar se é para guardar.
    public static void Fechar(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
    public static void Tecla(byte k) { keybd_event(k, 0, 1, UIntPtr.Zero); keybd_event(k, 0, 3, UIntPtr.Zero); }
    /// Para a Reciclagem, sem janelas.
    public static int Reciclar(string caminho) {
      var o = new Operacao { func = 3, de = caminho + "\0\0", flags = 0x0040 | 0x0010 | 0x0400 | 0x0004 };
      int r = SHFileOperation(ref o);
      return r != 0 ? r : (o.parou ? -1 : 0);
    }
  }
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IVolume {
    int a(); int b(); int c(); int d();
    int SetMasterVolumeLevelScalar(float v, ref Guid g);
    int e();
    int GetMasterVolumeLevelScalar(out float v);
    int f(); int g(); int h(); int i();
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid g);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISaida { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISaidas { int a(); int GetDefaultAudioEndpoint(int fluxo, int papel, out ISaida s); }
  [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISessoes { int a(); int b(); int GetSessionEnumerator([MarshalAs(UnmanagedType.IUnknown)] out object e); }
  [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IListaSessoes { int GetCount(out int n); int GetSession(int i, [MarshalAs(UnmanagedType.IUnknown)] out object s); }
  [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ISessao { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int k(); [PreserveSig] int GetProcessId(out uint pid); }
  [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IVolumeSessao {
    int SetMasterVolume(float v, ref Guid g); int GetMasterVolume(out float v);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool m, ref Guid g);
  }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Saidas { }
  public static class Som {
    static IVolume Abrir() {
      ISaida s; object o; Guid id = typeof(IVolume).GUID;
      Marshal.ThrowExceptionForHR(((ISaidas)new Saidas()).GetDefaultAudioEndpoint(0, 1, out s));
      Marshal.ThrowExceptionForHR(s.Activate(ref id, 23, IntPtr.Zero, out o));
      return (IVolume)o;
    }
    /// O som de uma só aplicação, em todas as sessões que ela tenha. Devolve o que ficou, ou -1 se não tiver nenhuma.
    public static int DaApp(string processo, string app, int novo) {
      ISaida s; object o; Guid id = typeof(ISessoes).GUID, g = Guid.Empty; int n, ficou = -1;
      Marshal.ThrowExceptionForHR(((ISaidas)new Saidas()).GetDefaultAudioEndpoint(0, 1, out s));
      Marshal.ThrowExceptionForHR(s.Activate(ref id, 23, IntPtr.Zero, out o));
      Marshal.ThrowExceptionForHR(((ISessoes)o).GetSessionEnumerator(out o));
      var todas = (IListaSessoes)o;
      Marshal.ThrowExceptionForHR(todas.GetCount(out n));
      for (int i = 0; i < n; i++) {
        uint pid; float v;
        if (todas.GetSession(i, out o) != 0 || ((ISessao)o).GetProcessId(out pid) != 0 || pid == 0) continue;
        if (!Janelas.Pertence(pid, processo, app)) continue;
        var som = (IVolumeSessao)o;
        if (novo >= 0) {
          Marshal.ThrowExceptionForHR(som.SetMasterVolume(novo / 100f, ref g));
          Marshal.ThrowExceptionForHR(som.SetMute(novo == 0, ref g));
        }
        Marshal.ThrowExceptionForHR(som.GetMasterVolume(out v));
        ficou = (int)Math.Round(v * 100);
      }
      return ficou;
    }
    public static int Ler() { float v; Marshal.ThrowExceptionForHR(Abrir().GetMasterVolumeLevelScalar(out v)); return (int)Math.Round(v * 100); }
    public static void Mudar(int v) {
      Guid g = Guid.Empty; var som = Abrir();
      Marshal.ThrowExceptionForHR(som.SetMasterVolumeLevelScalar(v / 100f, ref g));
      Marshal.ThrowExceptionForHR(som.SetMute(v == 0, ref g));
    }
  }
}
'@
}

function Get-JanelasDe($App) {
  Initialize-Janelas
  $processo = Get-Campo $App 'processo'
  # A página do ASTRO abre-se no mesmo navegador: fechar o navegador não a fecha.
  @([Astro.Janelas]::Listar() | Where-Object { ($_.AppId -eq $App.id -or ($processo -and $_.Processo -eq $processo)) -and $_.Titulo -notmatch '^ASTRO\b' -and $_.Titulo -ne 'Program Manager' })
}

# --- A rede de casa -----------------------------------------------------------

function Initialize-Rede {
  if ('Astro.Rede' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
namespace Astro {
  public static class Rede {
    [StructLayout(LayoutKind.Explicit, Size = 88)]
    struct Vizinho {
      [FieldOffset(0)] public ushort familia;
      [FieldOffset(4)] public uint endereco;
      [FieldOffset(28)] public uint placa;
      [FieldOffset(40)] public ulong fisico;
      [FieldOffset(72)] public uint tamanho;
    }
    [DllImport("iphlpapi.dll")] static extern int ResolveIpNetEntry2(ref Vizinho v, IntPtr origem);
    /// O endereço físico de quem responde agora. O Windows esquece o que tinha guardado e volta a perguntar.
    public static string Fisico(int placa, string ip) {
      var v = new Vizinho { familia = 2, endereco = BitConverter.ToUInt32(IPAddress.Parse(ip).GetAddressBytes(), 0), placa = (uint)placa };
      if (ResolveIpNetEntry2(ref v, IntPtr.Zero) != 0 || v.tamanho != 6) return null;
      return BitConverter.ToString(BitConverter.GetBytes(v.fisico), 0, 6).Replace("-", ":").ToLowerInvariant();
    }
    public static Dictionary<string, string> Perguntar(int placa, string[] ips) {
      var vistos = new ConcurrentDictionary<string, string>();
      // Um telemóvel a dormir às vezes só responde à segunda.
      for (int volta = 0; volta < 2; volta++) {
        var todas = new List<Thread>();
        // Quem não existe demora uns 3 segundos a não responder: por isso é tudo ao mesmo tempo.
        foreach (string um in ips) {
          string ip = um;
          if (vistos.ContainsKey(ip)) continue;
          var t = new Thread(() => { string m = Fisico(placa, ip); if (m != null) vistos[ip] = m; }, 262144);
          t.IsBackground = true; t.Start(); todas.Add(t);
        }
        foreach (var t in todas) t.Join();
      }
      return new Dictionary<string, string>(vistos);
    }
    /// Os nomes que se souberem dentro do tempo. Em fios próprios: os do .NET são os mesmos com que o agente fala com o ASTRO, e com muitos aparelhos ele ficava à espera.
    public static Dictionary<string, string> Nomes(string[] ips, int ms) {
      var nomes = new ConcurrentDictionary<string, string>();
      var todas = new List<Thread>();
      var fim = DateTime.UtcNow.AddMilliseconds(ms);
      foreach (string um in ips) {
        string ip = um;
        var t = new Thread(() => { try { string n = Dns.GetHostEntry(ip).HostName; if (!String.IsNullOrEmpty(n) && n != ip) nomes[ip] = n.Split('.')[0]; } catch (Exception) { } }, 262144);
        t.IsBackground = true; t.Start(); todas.Add(t);
      }
      foreach (var t in todas) t.Join(Math.Max(1, (int)(fim - DateTime.UtcNow).TotalMilliseconds));
      return new Dictionary<string, string>(nomes);
    }
  }
}
'@
}

# As redes de casa possíveis: um cabo ou Wi-Fi ligado, com um router, e num endereço privado. As VPN ficam de fora.
function Get-Redes {
  foreach ($placa in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($placa.OperationalStatus -ne 'Up' -or $placa.NetworkInterfaceType -notin 'Ethernet', 'GigabitEthernet', 'Wireless80211') { continue }
    $dados = $placa.GetIPProperties()
    $router = @($dados.GatewayAddresses | ForEach-Object { $_.Address } | Where-Object { $_.AddressFamily -eq 'InterNetwork' -and "$_" -ne '0.0.0.0' })
    $meu = @($dados.UnicastAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and "$($_.Address)" -match '^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.' })
    if (-not $router.Count -or -not $meu.Count) { continue }
    [pscustomobject]@{
      Placa = $dados.GetIPv4Properties().Index; Meu = "$($meu[0].Address)"; Router = "$($router[0])"; Prefixo = $meu[0].PrefixLength
      MeuFisico = (($placa.GetPhysicalAddress().GetAddressBytes() | ForEach-Object { $_.ToString('x2') }) -join ':')
    }
  }
}

# Só os vizinhos mais próximos: numa rede maior do que as de casa, os 254 à volta do PC.
function Get-Vizinhanca($Rede) {
  $bytes = [Net.IPAddress]::Parse($Rede.Meu).GetAddressBytes()
  $livres = 32 - [math]::Max(24, [int]$Rede.Prefixo)
  $quantos = [int][math]::Pow(2, $livres)
  $inicio = $bytes[3] - ($bytes[3] % $quantos)
  @(for ($i = $inicio + 1; $i -lt $inicio + $quantos - 1; $i++) { "$($bytes[0]).$($bytes[1]).$($bytes[2]).$i" }) | Where-Object { $_ -ne $Rede.Meu }
}

# Pergunta à rede quem se quer apresentar (UPnP), como faz o próprio Windows. Só lê a apresentação que cada aparelho publica.
function Get-Apresentacoes([string]$Meu, [string[]]$Vivos) {
  $onde = @{}
  $udp = New-Object Net.Sockets.UdpClient (New-Object Net.IPEndPoint ([Net.IPAddress]::Parse($Meu)), 0)
  try {
    $grupo = New-Object Net.IPEndPoint ([Net.IPAddress]::Parse('239.255.255.250')), 1900
    foreach ($alvo in 'upnp:rootdevice', 'ssdp:all', 'upnp:rootdevice') {
      $texto = [Text.Encoding]::ASCII.GetBytes("M-SEARCH * HTTP/1.1`r`nHOST: 239.255.255.250:1900`r`nMAN: `"ssdp:discover`"`r`nMX: 2`r`nST: $alvo`r`n`r`n")
      $null = $udp.Send($texto, $texto.Length, $grupo)
    }
    $limite = [DateTime]::UtcNow.AddSeconds(3.5)
    while ([DateTime]::UtcNow -lt $limite) {
      if (-not $udp.Available) { Start-Sleep -Milliseconds 50; continue }
      $de = New-Object Net.IPEndPoint ([Net.IPAddress]::Any), 0
      $veio = [Text.Encoding]::ASCII.GetString($udp.Receive([ref]$de))
      $ip = "$($de.Address)"
      # Cada aparelho só fala por si: um endereço de outro sítio não se abre.
      if ($Vivos -contains $ip -and -not $onde.ContainsKey($ip) -and $veio -match '(?im)^LOCATION:\s*(http://([\d.]+)(:\d+)?/\S*)' -and $Matches[2] -eq $ip) { $onde[$ip] = $Matches[1] }
    }
  } finally { $udp.Close() }
  $lidas = @{}
  if (-not $onde.Count) { return $lidas }
  $semDesvios = New-Object Net.Http.HttpClientHandler
  $semDesvios.AllowAutoRedirect = $false; $semDesvios.UseProxy = $false
  $cliente = New-Object Net.Http.HttpClient $semDesvios
  $cliente.Timeout = [TimeSpan]::FromSeconds(4); $cliente.MaxResponseContentBufferSize = 200KB
  try {
    $pedidos = @{}
    foreach ($ip in $onde.Keys) { $pedidos[$ip] = $cliente.GetByteArrayAsync($onde[$ip]) }
    foreach ($ip in $pedidos.Keys) {
      try {
        $regras = New-Object Xml.XmlReaderSettings
        $regras.DtdProcessing = 'Prohibit'; $regras.XmlResolver = $null
        $xml = New-Object Xml.XmlDocument
        $xml.XmlResolver = $null
        $xml.Load([Xml.XmlReader]::Create((New-Object IO.MemoryStream (, $pedidos[$ip].GetAwaiter().GetResult())), $regras))
        $lidas[$ip] = [pscustomobject]@{ Url = $onde[$ip]; Xml = $xml }
      } catch { continue }
    }
  } finally { $cliente.Dispose() }
  $lidas
}

# O que o router diz da ligação à internet, pela interface normalizada (UPnP IGD). Não pede senha, e aqui só se lê.
function Get-EstadoRouter($Apresentacao, [string]$Ip) {
  foreach ($servico in $Apresentacao.Xml.SelectNodes("//*[local-name()='service']")) {
    $tipo = $servico.SelectSingleNode("*[local-name()='serviceType']"); $controlo = $servico.SelectSingleNode("*[local-name()='controlURL']")
    if (-not $tipo -or -not $controlo -or $tipo.InnerText -notmatch '^urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:\d$') { continue }
    $url = New-Object Uri (New-Object Uri $Apresentacao.Url), $controlo.InnerText
    if ($url.Scheme -ne 'http' -or $url.Host -ne $Ip) { continue }
    $sem = New-Object Net.Http.HttpClientHandler
    $sem.AllowAutoRedirect = $false; $sem.UseProxy = $false
    $cliente = New-Object Net.Http.HttpClient $sem
    $cliente.Timeout = [TimeSpan]::FromSeconds(4); $cliente.MaxResponseContentBufferSize = 50KB
    try {
      $corpo = "<?xml version=`"1.0`"?><s:Envelope xmlns:s=`"http://schemas.xmlsoap.org/soap/envelope/`" s:encodingStyle=`"http://schemas.xmlsoap.org/soap/encoding/`"><s:Body><u:GetStatusInfo xmlns:u=`"$($tipo.InnerText)`"/></s:Body></s:Envelope>"
      $pedido = New-Object Net.Http.StringContent $corpo, ([Text.Encoding]::UTF8), 'text/xml'
      $pedido.Headers.Add('SOAPAction', "`"$($tipo.InnerText)#GetStatusInfo`"")
      $texto = $Utf8.GetString($cliente.PostAsync($url, $pedido).GetAwaiter().GetResult().Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
      if ($texto -match '<NewConnectionStatus[^>]*>\s*(\w+)\s*<') {
        $estado = [ordered]@{ internet = $Matches[1] -eq 'Connected' }
        if ($texto -match '<NewUptime[^>]*>\s*(\d{1,10})\s*<') { $estado.up_seconds = [long]$Matches[1] }
        return $estado
      }
    } catch { continue } finally { $cliente.Dispose() }
  }
}

# Tudo o que se vê, em JSON. Corre à parte.
function Get-RedeDeCasa([string]$Casa) {
  $rede = @(Get-Redes | Where-Object { [Astro.Rede]::Fisico($_.Placa, $_.Router) -eq $Casa })[0]
  if (-not $rede) { return '{"home":false}' }
  $vivos = [Astro.Rede]::Perguntar($rede.Placa, [string[]]@(Get-Vizinhanca $rede))
  $vivos[$rede.Router] = $Casa
  $ips = [string[]]@($vivos.Keys)
  $nomes = [Astro.Rede]::Nomes($ips, 6000)
  $falam = Get-Apresentacoes $rede.Meu $ips
  $todos = @(foreach ($ip in $ips) {
    $um = [ordered]@{ ip = $ip; mac = $vivos[$ip] }
    if ($nomes.ContainsKey($ip)) { $um.name = $nomes[$ip] }
    if ($falam[$ip]) {
      $nome = $falam[$ip].Xml.SelectSingleNode("//*[local-name()='device']/*[local-name()='friendlyName']")
      $modelo = $falam[$ip].Xml.SelectSingleNode("//*[local-name()='device']/*[local-name()='modelName']")
      if ($nome -and $nome.InnerText.Trim()) { $um.name = $nome.InnerText.Trim() }
      if ($modelo) { $um.model = $modelo.InnerText }
    }
    if ($ip -eq $rede.Router) { $um.role = 'router' }
    $um
  })
  $todos += [ordered]@{ ip = $rede.Meu; mac = $rede.MeuFisico; name = [Environment]::MachineName; role = 'pc' }
  $visto = [ordered]@{ home = $true; devices = [object[]]$todos }
  if ($falam[$rede.Router]) { $estado = Get-EstadoRouter $falam[$rede.Router] $rede.Router; if ($estado) { $visto.router = $estado } }
  ConvertTo-Json $visto -Depth 5 -Compress
}

$script:Olhar = $null

# Ver a rede demora uns 10 segundos. Faz-se à parte, para o agente continuar a receber ordens.
function Invoke-Rede($P) {
  if (-not (Get-Campo $P 'start')) {
    if (-not $script:Olhar) { throw 'Ninguém mandou ver a rede.' }
    if (-not $script:Olhar.Vez.IsCompleted) { return [ordered]@{ ready = $false } }
    $olhar = $script:Olhar; $script:Olhar = $null
    try { return "$(@($olhar.Quem.EndInvoke($olhar.Vez))[-1])" | ConvertFrom-Json } finally { $olhar.Quem.Dispose() }
  }
  if (-not $NoWindows) { throw 'Só no Windows.' }
  $casa = Get-Campo (Read-Autorizado) 'casa'
  if (-not $casa) { throw 'Ainda não sei qual é a rede de casa. No PC, em casa: menu Iniciar, ASTRO - Esta é a rede de casa.' }
  if (-not $script:Olhar) {
    Initialize-Rede
    $quem = [PowerShell]::Create()
    $guiao = "`$ErrorActionPreference = 'Stop'; Set-StrictMode -Version 2; Add-Type -AssemblyName System.Net.Http; `$Utf8 = New-Object Text.UTF8Encoding `$false`n"
    foreach ($nome in 'Get-Redes', 'Get-Vizinhanca', 'Get-Apresentacoes', 'Get-EstadoRouter', 'Get-RedeDeCasa') { $guiao += "function $nome {$((Get-Item "function:$nome").Definition)}`n" }
    $null = $quem.AddScript("param(`$Casa)`n$guiao`nGet-RedeDeCasa `$Casa").AddArgument($casa)
    $script:Olhar = @{ Quem = $quem; Vez = $quem.BeginInvoke() }
  }
  [ordered]@{ started = $true }
}

# A rede de casa é a do router que o PC tem agora. Reconhece-se pelo endereço físico dele, que não muda com o nome do Wi-Fi.
function Set-Casa {
  if (-not $NoWindows) { return $false }
  Initialize-Rede
  $router = @(Get-Redes | ForEach-Object { [Astro.Rede]::Fisico($_.Placa, $_.Router) } | Where-Object { $_ })[0]
  if (-not $router) { return $false }
  $lista = Read-Autorizado
  $lista | Add-Member -NotePropertyName casa -NotePropertyValue $router -Force
  Save-Lista $lista
  $true
}

# --- As ações -----------------------------------------------------------------

# O que só se faz depois de o ASTRO saber que correu bem: suspender e desligar cortam a ligação.
$script:Depois = $null

function Invoke-Estado {
  $lista = Read-Autorizado
  $estado = [ordered]@{
    on = $true; computer = [Environment]::MachineName
    folders = [object[]]@($lista.pastas | ForEach-Object { $_.nome })
    apps = [object[]]@($lista.aplicacoes | ForEach-Object { $_.nome })
    sites = [object[]]@($lista.sites | ForEach-Object { $_.nome })
    tasks = [object[]]@(Get-ChildItem -LiteralPath $Tarefas -Filter '*.ps1' -ErrorAction SilentlyContinue | ForEach-Object { $_.BaseName })
    free_disk_gb = [math]::Round(([IO.DriveInfo][IO.Path]::GetPathRoot($Base)).AvailableFreeSpace / 1GB)
  }
  if ($NoWindows) {
    Initialize-Janelas
    $estado.open_apps = [object[]]@($lista.aplicacoes | Where-Object { @(Get-JanelasDe $_).Count } | ForEach-Object { $_.nome })
    try { $estado.volume = [Astro.Som]::Ler() } catch { $estado.volume = $null }
    $estado.on_since = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('s')
  }
  $estado
}

function Get-Discos {
  @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady -and $_.TotalSize -gt 32GB } | ForEach-Object {
    [ordered]@{ drive = $_.Name.TrimEnd('\'); free_gb = [math]::Round($_.AvailableFreeSpace / 1GB, 1); total_gb = [math]::Round($_.TotalSize / 1GB) }
  })
}

function Get-Memoria {
  $so = Get-CimInstance Win32_OperatingSystem -Property TotalVisibleMemorySize, FreePhysicalMemory, LastBootUpTime
  [ordered]@{
    memory_percent = [int][math]::Round(100 * (1 - $so.FreePhysicalMemory / $so.TotalVisibleMemorySize))
    memory_gb = [math]::Round($so.TotalVisibleMemorySize / 1MB)
    top_memory = [object[]]@(Get-Process | Group-Object ProcessName | ForEach-Object {
      [pscustomobject]@{ name = $_.Name; gb = [math]::Round(($_.Group | Measure-Object PrivateMemorySize64 -Sum).Sum / 1GB, 1) }
    } | Where-Object { $_.gb -ge 0.3 } | Sort-Object gb -Descending | Select-Object -First 5)
    on_since = $so.LastBootUpTime.ToString('s')
  }
}

# O que se vê de poucos em poucos minutos, para avisar a tempo. Não mede o processador, que demora.
function Invoke-Vigia {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  $sinais = Get-Memoria
  $sinais.disks = [object[]]@(Get-Discos)
  $sinais
}

function Get-Medida {
  # Pelos contadores do Windows: vê todos os programas sem ser administrador, e os nomes não mudam com a língua.
  @{
    programas = @(Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property Name, IDProcess, PercentProcessorTime, Timestamp_Sys100NS)
    disco = Get-CimInstance Win32_PerfRawData_PerfDisk_PhysicalDisk -Filter "Name = '_Total'" -Property PercentIdleTime, Timestamp_Sys100NS
  }
}

function Invoke-Saude {
  $saude = Invoke-Vigia
  try {
    $antes = Get-Medida; Start-Sleep -Seconds 3; $depois = Get-Medida
    $vistos = @{}
    foreach ($um in $antes.programas) { $vistos["$($um.Name)|$($um.IDProcess)"] = $um }
    $gasto = @{}; $parado = 0.0
    foreach ($um in $depois.programas) {
      $dantes = $vistos["$($um.Name)|$($um.IDProcess)"]
      if (-not $dantes -or $um.Name -eq '_Total') { continue }
      $tempo = [double]$um.Timestamp_Sys100NS - [double]$dantes.Timestamp_Sys100NS
      if ($tempo -le 0) { continue }
      $parte = 100 * ([double]$um.PercentProcessorTime - [double]$dantes.PercentProcessorTime) / $tempo / [Environment]::ProcessorCount
      if ($um.IDProcess -eq 0) { $parado = $parte; continue }
      $nome = $um.Name -replace '#\d+$', ''
      $gasto[$nome] = [double]$gasto[$nome] + $parte
    }
    $saude.cpu_percent = [int][math]::Max(0, [math]::Min(100, [math]::Round(100 - $parado)))
    $saude.top_cpu = [object[]]@($gasto.GetEnumerator() | Where-Object { $_.Value -ge 1 } | Sort-Object Value -Descending | Select-Object -First 5 |
      ForEach-Object { [ordered]@{ name = $_.Key; percent = [int][math]::Round($_.Value) } })
    $tempo = [double]$depois.disco.Timestamp_Sys100NS - [double]$antes.disco.Timestamp_Sys100NS
    $livre = 100 * ([double]$depois.disco.PercentIdleTime - [double]$antes.disco.PercentIdleTime) / $tempo
    $saude.disk_busy_percent = [int][math]::Max(0, [math]::Min(100, [math]::Round(100 - $livre)))
  } catch { $saude.note = 'O Windows não deu os contadores do processador e do disco.' }
  $saude
}

function Invoke-Listar($P) {
  $pedido = Get-Campo $P 'path'; $procura = Get-Campo $P 'search'
  $inicios = @(if ($pedido) { Resolve-Caminho $pedido -TemDeExistir } elseif ($procura) { (Read-Autorizado).pastas | ForEach-Object { Resolve-Caminho $_.nome } })
  if (-not $inicios.Count) { return [ordered]@{ folders = [object[]]@((Read-Autorizado).pastas | ForEach-Object { $_.nome }) } }
  $achados = New-Object Collections.Generic.List[object]
  $fila = New-Object Collections.Generic.Queue[object]
  foreach ($inicio in $inicios) {
    if (-not (Test-Path -LiteralPath $inicio.Completo -PathType Container)) { throw 'Isso é um arquivo, não uma pasta.' }
    $fila.Enqueue($inicio)
  }
  $limite = [DateTime]::UtcNow.AddSeconds(15); $parcial = $false
  $querido = if ($procura) { Get-Simples $procura }
  while ($fila.Count) {
    if ([DateTime]::UtcNow -gt $limite) { $parcial = $true; break }
    $pasta = $fila.Dequeue()
    foreach ($um in @(Get-ChildItem -LiteralPath $pasta.Completo -ErrorAction SilentlyContinue)) {
      $mostrado = "$($pasta.Mostrado)/$($um.Name)"
      $ligacao = $um.LinkType -in 'SymbolicLink', 'Junction'
      if ($procura -and $um.PSIsContainer -and -not $ligacao) { $fila.Enqueue([pscustomobject]@{ Completo = $um.FullName; Mostrado = $mostrado }) }
      if ($ligacao -or ($procura -and -not (Get-Simples $um.Name).Contains($querido))) { continue }
      $achados.Add([pscustomobject]@{ Mostrado = $mostrado; Item = $um })
    }
  }
  $ordem = @($achados | Sort-Object { $_.Item.LastWriteTimeUtc } -Descending)
  [ordered]@{
    total = $ordem.Count
    partial = $parcial -or $ordem.Count -gt 100
    items = [object[]]@($ordem | Select-Object -First 100 | ForEach-Object {
        $linha = [ordered]@{ path = $_.Mostrado; modified = $_.Item.LastWriteTime.ToString('yyyy-MM-dd HH:mm') }
        if ($_.Item.PSIsContainer) { $linha.folder = $true } else { $linha.kb = [math]::Ceiling($_.Item.Length / 1KB) }
        $linha
      })
  }
}

function Invoke-Ler($P) {
  $onde = Resolve-Caminho $P.path -TemDeExistir
  Assert-Extensao $onde.Completo $LER 'ler'
  if ((Get-Item -LiteralPath $onde.Completo).Length -gt 2MB) { throw 'Esse arquivo é grande demais para ler.' }
  $bytes = [IO.File]::ReadAllBytes($onde.Completo)
  try {
    $texto = (New-Object IO.StreamReader (New-Object IO.MemoryStream (, $bytes)), (New-Object Text.UTF8Encoding $false, $true), $true).ReadToEnd()
  } catch {
    # Ficheiros antigos do Windows.
    $texto = [Text.Encoding]::GetEncoding(28591).GetString($bytes)
  }
  $cortado = $texto.Length -gt $MAX_TEXTO
  if ($cortado) { $texto = $texto.Substring(0, $MAX_TEXTO) }
  [ordered]@{ path = $onde.Mostrado; cut = $cortado; text = $texto }
}

function Invoke-Trazer($P) {
  $onde = Resolve-Caminho $P.path -TemDeExistir
  Assert-Extensao $onde.Completo $DOCUMENTOS 'abrir'
  # Com o documento aberto no Word ou no Excel, lê-se na mesma.
  $ficheiro = New-Object IO.FileStream $onde.Completo, ([IO.FileMode]::Open), ([IO.FileAccess]::Read), ([IO.FileShare]'ReadWrite, Delete')
  try {
    if ($ficheiro.Length -gt $MAX_DOCUMENTO) { throw 'Esse arquivo é grande demais: abro até 20 MB.' }
    $inicio = [long]$P.offset
    if ($inicio -lt 0 -or $inicio -gt $ficheiro.Length) { throw 'O arquivo mudou enquanto o lia.' }
    $null = $ficheiro.Seek($inicio, [IO.SeekOrigin]::Begin)
    $bytes = New-Object byte[] ([math]::Min($PEDACO, $ficheiro.Length - $inicio))
    $lidos = 0
    while ($lidos -lt $bytes.Length) {
      $mais = $ficheiro.Read($bytes, $lidos, $bytes.Length - $lidos)
      if (-not $mais) { throw 'O arquivo mudou enquanto o lia.' }
      $lidos += $mais
    }
    [ordered]@{ path = $onde.Mostrado; size = $ficheiro.Length; modified = "$([IO.File]::GetLastWriteTimeUtc($onde.Completo).Ticks)"; data = [Convert]::ToBase64String($bytes) }
  } finally { $ficheiro.Dispose() }
}

function Open-Endereco([string]$Alvo) {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Start-Process -FilePath $Alvo | Out-Null
}

function Invoke-Abrir($P) {
  $lista = Read-Autorizado
  if ($P.target -notmatch '[\\/]') {
    $site = Find-Nome $lista.sites $P.target
    $app = Find-Nome $lista.aplicacoes $P.target
    if ($app) {
      if ($app.id -match '^steam://rungameid/\d+$') { Open-Endereco $app.id }
      elseif ($app.id -match '["\r\n]') { throw 'O registo dessa aplicação não é válido.' }
      else { Start-Process -FilePath "$env:windir\explorer.exe" -ArgumentList "`"shell:AppsFolder\$($app.id)`"" }
      return [ordered]@{ asked_to_open = $app.nome }
    }
    if ($site) {
      if ($site.endereco -notmatch '^https://[^\s"]+$') { throw 'O endereço desse site não é válido.' }
      Open-Endereco $site.endereco
      return [ordered]@{ asked_to_open = $site.nome }
    }
    if (-not (Find-Nome $lista.pastas $P.target)) { throw "$($P.target) não está na lista autorizada. Para autorizar uma aplicação: menu Iniciar, ASTRO - Autorizar aplicações." }
  }
  $onde = Resolve-Caminho $P.target -TemDeExistir
  if (Test-Path -LiteralPath $onde.Completo -PathType Container) {
    # Com a barra no fim só pode ser a pasta. Sem ela, o Windows pode abrir um programa ao lado com o mesmo nome: "Fotos.exe".
    Open-Endereco ($onde.Completo.TrimEnd($Barra) + $Barra)
  } else {
    Assert-Extensao $onde.Completo $ABRIR 'abrir'
    Open-Endereco $onde.Completo
  }
  [ordered]@{ asked_to_open = $onde.Mostrado }
}

function Get-AppReconhecida([string]$Nome) {
  $app = Find-Nome (Read-Autorizado).aplicacoes $Nome
  if (-not $app) { throw "$Nome não está na lista autorizada. Para autorizar uma aplicação: menu Iniciar, ASTRO - Autorizar aplicações." }
  if (-not (Get-Campo $app 'processo') -and $app.id -notmatch '!') { throw "Sei abrir $($app.nome), mas não reconheço a janela dele." }
  $app
}

# Como estavam as últimas janelas em que se mexeu, para "desfaz isso". Perde-se ao fechar o agente.
$script:Antes = New-Object Collections.Specialized.OrderedDictionary
$script:Vez = 0

function Undo-Janela([string]$Qual) {
  if (-not $script:Antes.Contains($Qual)) { throw 'Já não sei como essa janela estava.' }
  $janelas = @($script:Antes[$Qual]); $script:Antes.Remove($Qual)
  $falharam = @($janelas | Where-Object { -not [Astro.Janelas]::Repor($_) }).Count
  if ($falharam) { throw 'A janela não voltou ao lugar: pode já ter sido fechada.' }
  [ordered]@{ restored = $true }
}

function Invoke-Janela($P) {
  if ($P.place -ceq 'undo') { return Undo-Janela $P.undo }
  $como = $P.place; $monitor = Get-Campo $P 'monitor'; $alvo = Get-Campo $P 'target'
  if ('minimize', 'maximize', 'restore', 'left', 'right', 'front', 'monitor' -cnotcontains $como) { throw 'Não conheço essa mudança de janela.' }
  if ($null -ne $monitor -and ($monitor -isnot [int] -and $monitor -isnot [long] -or $monitor -lt 1 -or $monitor -gt 16)) { throw 'Os monitores contam-se a partir de 1.' }
  $app = if ($alvo) { Get-AppReconhecida $alvo }
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Initialize-Janelas
  if ($como -ceq 'monitor') {
    $quantos = [Astro.Janelas]::QuantosMonitores()
    if ($quantos -lt 2) { throw 'Este PC só tem um monitor ligado.' }
    if ($monitor -gt $quantos) { throw "Este PC só tem $quantos monitores ligados." }
  }
  if ($app) {
    $janelas = @(Get-JanelasDe $app)
    if (-not $janelas.Count) { throw "$($app.nome) não está aberto." }
    # Minimizar é para a aplicação toda. O resto, só para a janela que está mais à frente.
    if ($como -cne 'minimize') {
      $visiveis = @($janelas | Where-Object { -not [Astro.Janelas]::Minimizada($_.Hwnd) })
      $janelas = @(@($visiveis) + @($janelas) | Select-Object -First 1)
    }
    $nome = $app.nome
  } else {
    # "Esta janela" é a que está à frente, sem contar com a página do ASTRO.
    $janelas = @([Astro.Janelas]::Listar() | Where-Object { $_.Titulo -notmatch '^ASTRO\b' -and $_.Titulo -ne 'Program Manager' -and -not [Astro.Janelas]::Minimizada($_.Hwnd) } | Select-Object -First 1)
    if (-not $janelas.Count) { throw 'Não há nenhuma janela aberta.' }
    $nome = $janelas[0].Processo
  }
  $vez = [string](++$script:Vez)
  $script:Antes[$vez] = @($janelas | ForEach-Object { [Astro.Janelas]::Guardar($_.Hwnd) })
  if ($script:Antes.Count -gt 40) { $script:Antes.RemoveAt(0) }
  $falharam = @($janelas | Where-Object { -not [Astro.Janelas]::Mexer($_.Hwnd, $como, [int]$monitor) }).Count
  if ($falharam) { throw "Mandei, mas a janela de $nome não ficou como pedido. Pode não deixar mudar o tamanho, ou estar aberta como administrador." }
  $feito = [ordered]@{ window = $nome; place = $como; confirmed = $true }
  # Uma janela que só passou à frente não estava em lado nenhum a que se possa voltar.
  if ($como -cne 'front' -or $script:Antes[$vez][0].Minimizada) { $feito.undo = $vez }
  $feito
}

function Invoke-SomDe($P) {
  $app = Get-AppReconhecida $P.target
  $volume = $P.volume
  if ($volume -isnot [int] -and $volume -isnot [long] -or $volume -lt 0 -or $volume -gt 100) { throw 'O volume vai de 0 a 100.' }
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Initialize-Janelas
  $antes = [Astro.Som]::DaApp((Get-Campo $app 'processo'), $app.id, -1)
  $ficou = [Astro.Som]::DaApp((Get-Campo $app 'processo'), $app.id, [int]$volume)
  if ($ficou -lt 0) { throw "$($app.nome) não está usando o som agora, por isso não há volume para mudar." }
  [ordered]@{ app = $app.nome; volume = $ficou; before = $antes }
}

function Invoke-Fechar($P) {
  $app = Get-AppReconhecida $P.target
  $janelas = @(Get-JanelasDe $app)
  if (-not $janelas.Count) { throw "$($app.nome) não está aberto." }
  $janelas | ForEach-Object { [Astro.Janelas]::Fechar($_.Hwnd) }
  $limite = [DateTime]::UtcNow.AddSeconds(5)
  do { Start-Sleep -Milliseconds 300; $restam = @(Get-JanelasDe $app).Count } while ($restam -and [DateTime]::UtcNow -lt $limite)
  $feito = [ordered]@{ app = $app.nome; closed = $restam -eq 0 }
  if ($restam) { $feito.note = 'Ainda há uma janela aberta: pode estar perguntando se é para salvar.' }
  $feito
}

function Invoke-Som($P) {
  Initialize-Janelas
  $volume = Get-Campo $P 'volume'; $media = Get-Campo $P 'media'
  $antes = [Astro.Som]::Ler()
  if ($null -ne $volume) {
    if ($volume -isnot [int] -and $volume -isnot [long] -or $volume -lt 0 -or $volume -gt 100) { throw 'O volume vai de 0 a 100.' }
    [Astro.Som]::Mudar([int]$volume)
  }
  if ($media) {
    $tecla = @{ play_pause = 0xB3; next = 0xB0; previous = 0xB1 }[$media]
    if (-not $tecla) { throw 'Não conheço esse comando de música.' }
    [Astro.Janelas]::Tecla($tecla)
  }
  [ordered]@{ volume = [Astro.Som]::Ler(); before = $antes }
}

# Uma chamada do Windows que só responde mais tarde. O PowerShell não sabe esperar por elas sozinho.
function Wait-Resposta($Pedido, [type]$Tipo) {
  $esperar = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  $tarefa = $esperar.MakeGenericMethod($Tipo).Invoke($null, @($Pedido))
  if (-not $tarefa.Wait(5000)) { throw 'O Windows não respondeu a tempo.' }
  $tarefa.Result
}

# O mesmo que o Windows mostra ao lado do volume. Não usa contas: é a própria aplicação que diz o que toca.
function Invoke-ATocar {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $gestores = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $dados = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
  $gestor = Wait-Resposta ($gestores::RequestAsync()) $gestores
  $curto = { param($Texto) $limpo = "$Texto".Trim(); if ($limpo.Length -gt 200) { $limpo.Substring(0, 200) } else { $limpo } }
  $falha = $null
  $tudo = @(foreach ($sessao in $gestor.GetSessions()) {
    # Uma aplicação pode fechar-se a meio: ficam as outras.
    try {
      $estado = "$($sessao.GetPlaybackInfo().PlaybackStatus)"
      if ($estado -cnotin 'Playing', 'Paused') { continue }
      $faixa = Wait-Resposta ($sessao.TryGetMediaPropertiesAsync()) $dados
      # "Spotify.exe", ou "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" se vier da Store.
      $uma = [ordered]@{ app = (& $curto (($sessao.SourceAppUserModelId -replace '^.*!', '') -replace '\.exe$', '')); playing = $estado -ceq 'Playing'; title = & $curto $faixa.Title }
      if ($faixa.Artist) { $uma.artist = & $curto $faixa.Artist }
      if ($uma.title) { [pscustomobject]$uma }
    } catch { $falha = $_ }
  })
  if ($falha -and -not $tudo.Count) { throw $falha }
  [ordered]@{ media = [object[]]@($tudo | Sort-Object playing -Descending | Select-Object -First 5) }
}

# O que a pessoa copiou, só quando ela pede. Os gestores de senhas marcam o que copiam, e isso não sai do PC.
function Invoke-Copiado {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Add-Type -AssemblyName System.Windows.Forms
  $dados = [Windows.Forms.Clipboard]::GetDataObject()
  if (-not $dados -or -not @($dados.GetFormats()).Count) { throw 'Não há nada copiado.' }
  $historia = $dados.GetData('CanIncludeInClipboardHistory')
  $escondido = $historia -is [IO.MemoryStream] -and $historia.Length -ge 4 -and [BitConverter]::ToInt32($historia.ToArray(), 0) -eq 0
  if ($escondido -or $dados.GetDataPresent('ExcludeClipboardContentFromMonitorProcessing') -or $dados.GetDataPresent('Clipboard Viewer Ignore')) {
    throw 'O programa de onde isso foi copiado marcou como secreto. Não leio.'
  }
  $texto = "$($dados.GetData([Windows.Forms.DataFormats]::UnicodeText))"
  if (-not $texto.Trim()) { throw 'O que está copiado não é texto.' }
  $cortado = $texto.Length -gt $MAX_TEXTO
  if ($cortado) { $texto = $texto.Substring(0, $MAX_TEXTO) }
  [ordered]@{ cut = $cortado; text = $texto }
}

function New-PastaDe([string]$Caminho) {
  $pasta = Split-Path -Parent $Caminho
  if (-not (Test-Path -LiteralPath $pasta)) { [IO.Directory]::CreateDirectory($pasta) | Out-Null }
}

function Invoke-Escrever($P) {
  $onde = Resolve-Caminho $P.path
  Assert-Extensao $onde.Completo $ESCREVER 'criar'
  if (Test-Path -LiteralPath $onde.Completo) { throw 'Já existe um arquivo com esse nome, e não o substituo.' }
  New-PastaDe $onde.Completo
  $bytes = (New-Object Text.UTF8Encoding $true).GetPreamble() + $Utf8.GetBytes(($P.content -replace "`r?`n", "`r`n"))
  # CreateNew falha se entretanto apareceu lá outro.
  $ficheiro = [IO.File]::Open($onde.Completo, [IO.FileMode]::CreateNew)
  try { $ficheiro.Write($bytes, 0, $bytes.Length) } finally { $ficheiro.Dispose() }
  [ordered]@{ created = $onde.Mostrado }
}

function Invoke-Pasta($P) {
  $onde = Resolve-Caminho $P.path
  if ($onde.Raiz) { throw 'Falta o nome da pasta no caminho.' }
  if (Test-Path -LiteralPath $onde.Completo) { throw 'Já existe algo com esse nome, e não o substituo.' }
  New-PastaDe $onde.Completo
  $null = [IO.Directory]::CreateDirectory($onde.Completo)
  if (-not (Test-Path -LiteralPath $onde.Completo -PathType Container)) { throw 'Não consegui criar a pasta.' }
  if (@(Get-ChildItem -LiteralPath $onde.Completo -Force).Count) { throw 'Já existe algo com esse nome, e não o substituo.' }
  [ordered]@{ created = $onde.Mostrado }
}

# Junta os pedaços à parte e só no fim, com tudo conferido, o ficheiro aparece na pasta da pessoa.
function Invoke-Guardar($P) {
  $onde = Resolve-Caminho $P.path
  Assert-Extensao $onde.Completo $DOCUMENTOS 'guardar'
  if (Test-Path -LiteralPath $onde.Completo) { throw 'Já existe um arquivo com esse nome, e não o substituo.' }
  if ("$($P.id)" -cnotmatch '^[0-9a-f]{12}$' -or $P.total -gt $MAX_DOCUMENTO) { throw 'Esse pedido não é válido.' }
  $parte = Join-Path $Chegada "$($P.id).parte"
  $bytes = [Convert]::FromBase64String($P.data)
  if ($P.offset -eq 0) {
    [IO.Directory]::CreateDirectory($Chegada) | Out-Null
    # Restos de um pedido que ficou a meio.
    Get-ChildItem -LiteralPath $Chegada -Filter '*.parte' -File | Where-Object { $_.LastWriteTimeUtc -lt [DateTime]::UtcNow.AddHours(-1) } | ForEach-Object { [IO.File]::Delete($_.FullName) }
  }
  $ficheiro = [IO.File]::Open($parte, $(if ($P.offset -eq 0) { [IO.FileMode]::Create } else { [IO.FileMode]::Open }))
  try {
    if ($ficheiro.Length -ne $P.offset) { throw 'O documento chegou incompleto. Tente de novo.' }
    $null = $ficheiro.Seek(0, [IO.SeekOrigin]::End)
    $ficheiro.Write($bytes, 0, $bytes.Length)
    $chegou = $ficheiro.Length
  } finally { $ficheiro.Dispose() }
  if ($chegou -lt $P.total) { return [ordered]@{ received = $chegou } }
  try {
    if ((Get-FileHash -LiteralPath $parte -Algorithm SHA256).Hash -ne $P.sha256) { throw 'O documento chegou estragado. Tente de novo.' }
    # O que veio de outra pessoa abre no Word em modo protegido, como se tivesse sido transferido da Internet.
    if ($P.outside -and $NoWindows) { Set-Content -LiteralPath $parte -Stream 'Zone.Identifier' -Value '[ZoneTransfer]', 'ZoneId=3' }
    New-PastaDe $onde.Completo
    [IO.File]::Move($parte, $onde.Completo)
  } finally { [IO.File]::Delete($parte) }
  [ordered]@{ created = $onde.Mostrado }
}

function Test-Copia([string]$Caminho) {
  $le = New-Object IO.StreamReader $Caminho, $Utf8
  try { "$($le.ReadLine())".StartsWith($MARCA_COPIA, [StringComparison]::Ordinal) } finally { $le.Dispose() }
}

function Assert-SemLigacao([string]$Caminho) {
  if ((Test-Path -LiteralPath $Caminho) -and (Get-Item -LiteralPath $Caminho -Force).LinkType -in 'SymbolicLink', 'Junction') { throw 'A pasta da cópia é uma ligação para outro sítio, e não a sigo.' }
}

# A memória em texto, para a pessoa ler. Só mexe nos ficheiros que fez: os que ela criou ou mudou de cabeçalho ficam como estão.
function Invoke-Copia($P) {
  $novos = @{}
  foreach ($um in @($P.files | Where-Object { $_ })) {
    $partes = @([string]$um.path -split '/')
    $nome = $partes[-1]
    if ($partes.Count -gt 2 -or ($partes.Count -eq 2 -and $SUBPASTAS_COPIA -cnotcontains $partes[0]) -or $nome -notmatch '^[^<>:"/\\|?*\x00-\x1f]{1,120}\.md$' -or $nome.StartsWith('.')) { throw 'A cópia traz um nome que não é válido.' }
    if (-not ([string]$um.text).StartsWith($MARCA_COPIA, [StringComparison]::Ordinal)) { throw 'A cópia traz um ficheiro sem a marca do ASTRO.' }
    $novos[(@($PastaCopia) + $partes) -join $Barra] = [string]$um.text
  }
  $pastas = @($PastaCopia) + @($SUBPASTAS_COPIA | ForEach-Object { Join-Path $PastaCopia $_ })
  foreach ($pasta in $pastas) { Assert-SemLigacao $pasta }
  $deles = 0
  foreach ($caminho in $novos.Keys) {
    Assert-SemLigacao $caminho
    if (Test-Path -LiteralPath $caminho) {
      if (-not (Test-Copia $caminho)) { $deles++; continue }
      if ([IO.File]::ReadAllText($caminho, $Utf8) -ceq $novos[$caminho]) { continue }
    }
    New-PastaDe $caminho
    [IO.File]::WriteAllText($caminho, $novos[$caminho], $Utf8)
  }
  # O que a pessoa mandou esquecer também sai daqui.
  foreach ($pasta in $pastas) {
    if (-not (Test-Path -LiteralPath $pasta)) { continue }
    foreach ($ficheiro in @(Get-ChildItem -LiteralPath $pasta -Filter '*.md' -File)) {
      if (-not $novos.ContainsKey($ficheiro.FullName) -and (Test-Copia $ficheiro.FullName)) { [IO.File]::Delete($ficheiro.FullName) }
    }
  }
  [array]::Reverse($pastas)
  foreach ($pasta in $pastas) { if ((Test-Path -LiteralPath $pasta) -and -not @(Get-ChildItem -LiteralPath $pasta -Force).Count) { [IO.Directory]::Delete($pasta) } }
  [ordered]@{ files = $novos.Count; kept = $deles }
}

function Invoke-Mover($P) {
  $de = Resolve-Caminho $P.path -TemDeExistir
  $para = Resolve-Caminho $P.to
  if ($de.Raiz -or $para.Raiz) { throw 'Falta o nome do arquivo no caminho.' }
  if (Test-Path -LiteralPath $para.Completo) { throw 'Já existe algo com esse nome, e não o substituo.' }
  $pasta = Test-Path -LiteralPath $de.Completo -PathType Container
  # Mudar a extensão podia transformar um texto num programa.
  if (-not $pasta -and (Get-Extensao $de.Completo) -ne (Get-Extensao $para.Completo)) { throw 'O nome novo tem de ter a mesma extensão.' }
  if (($para.Completo + $Barra).StartsWith($de.Completo + $Barra, [StringComparison]::OrdinalIgnoreCase)) { throw 'Uma pasta não cabe dentro dela própria.' }
  New-PastaDe $para.Completo
  if ($pasta) { [IO.Directory]::Move($de.Completo, $para.Completo) } else { [IO.File]::Move($de.Completo, $para.Completo) }
  [ordered]@{ moved = $de.Mostrado; to = $para.Mostrado }
}

function Invoke-Reciclar($P) {
  $onde = Resolve-Caminho $P.path -TemDeExistir
  if ($onde.Raiz) { throw 'Não mando uma pasta autorizada inteira para a Reciclagem.' }
  if (-not $NoWindows) { throw 'Só no Windows.' }
  # Fora de um disco fixo, ou sem espaço na Reciclagem, o Windows apagaria de vez.
  if (([IO.DriveInfo][IO.Path]::GetPathRoot($onde.Completo)).DriveType -ne 'Fixed') { throw 'Nesse disco não há Reciclagem: apagaria de vez.' }
  $tamanho = (@(Get-Item -LiteralPath $onde.Completo -Force) + @(Get-ChildItem -LiteralPath $onde.Completo -Recurse -Force -ErrorAction SilentlyContinue) | Where-Object { -not $_.PSIsContainer } | Measure-Object Length -Sum).Sum
  foreach ($disco in @(Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume' -ErrorAction SilentlyContinue)) {
    $cabe = $disco.GetValue('MaxCapacity')
    if ($disco.GetValue('NukeOnDelete') -eq 1 -or ($cabe -and $tamanho -gt $cabe * 1MB)) { throw 'A Reciclagem está desligada ou é pequena demais para isso: apagaria de vez.' }
  }
  Initialize-Janelas
  $erro = [Astro.Janelas]::Reciclar($onde.Completo)
  if ($erro -or (Test-Path -LiteralPath $onde.Completo)) { throw "O Windows não deixou mandar para a Reciclagem (código $erro). O arquivo pode estar aberto." }
  [ordered]@{ in_recycle_bin = $onde.Mostrado }
}

function Get-UltimaLinha([string]$Caminho) {
  $ficheiro = [IO.File]::Open($Caminho, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try {
    if ($ficheiro.Length -eq 0) { return $null }
    $tomar = [Math]::Min(8000, $ficheiro.Length)
    $null = $ficheiro.Seek(-$tomar, [IO.SeekOrigin]::End)
    $bytes = New-Object byte[] $tomar
    $null = $ficheiro.Read($bytes, 0, $tomar)
    $linhas = @($Utf8.GetString($bytes) -split "`n" | Where-Object { $_.Trim() })
    # Se o pedaço começou a meio de uma linha, essa linha não serve.
    if ($tomar -lt $ficheiro.Length -and $linhas.Count) { $linhas = @($linhas | Select-Object -Skip 1) }
    if ($linhas.Count) { $linhas[-1] } else { $null }
  } finally { $ficheiro.Dispose() }
}

function Get-TipoClaude([string]$Linha) {
  if (-not $Linha) { return $null }
  try { [string](($Linha | ConvertFrom-Json).type) } catch { $null }
}

function Test-ClaudeVivo {
  foreach ($um in @(Get-Process -ErrorAction SilentlyContinue)) {
    if ($um.ProcessName -match '^(claude|claude-code)$') { return $true }
  }
  if ($NoWindows) {
    foreach ($um in @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)) {
      if ($um.CommandLine -and $um.CommandLine -match 'claude-code|\\claude\.exe|/claude |claude-code-linux') { return $true }
    }
  }
  $false
}

function Get-ProjetoClaude([string]$Pasta) {
  $nome = ($Pasta -replace '^-+', '')
  $ultimo = @($nome -split '[-_]')[-1]
  if ($ultimo -and $ultimo -match '^[\p{L}\p{N} ._-]{1,80}$') { $ultimo } else { 'Claude' }
}

# Só o estado: a trabalhar, à espera da pessoa, ou acabou. O texto da sessão não sai daqui.
function Invoke-Claude {
  $vivo = Test-ClaudeVivo
  $sessoes = @()
  $vistos = @{}
  foreach ($base in @($env:HOME, $HOME, $Perfil)) {
    if (-not $base) { continue }
    $raiz = Join-Path $base '.claude/projects'
    if ($vistos.ContainsKey($raiz) -or -not (Test-Path -LiteralPath $raiz)) { continue }
    $vistos[$raiz] = $true
    foreach ($pasta in @(Get-ChildItem -LiteralPath $raiz -Directory -ErrorAction SilentlyContinue)) {
      $projeto = Get-ProjetoClaude $pasta.Name
      foreach ($ficheiro in @(Get-ChildItem -LiteralPath $pasta.FullName -Filter '*.jsonl' -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 2)) {
        $idade = ([DateTime]::UtcNow - $ficheiro.LastWriteTimeUtc).TotalSeconds
        if ($idade -gt 6 * 3600) { continue }
        $tipo = Get-TipoClaude (Get-UltimaLinha $ficheiro.FullName)
        $estado = if ($vivo -and $idade -lt 20) { 'running' }
          elseif ($vivo -and $tipo -eq 'assistant') { 'waiting' }
          elseif (-not $vivo) { 'done' }
          else { 'running' }
        $id = ($ficheiro.BaseName -replace '[^\w.-]', '')
        if ($id.Length -gt 80) { $id = $id.Substring(0, 80) }
        if (-not $id) { continue }
        $sessoes += [ordered]@{ id = $id; project = $projeto; state = $estado }
      }
    }
  }
  if ($vivo -and -not $sessoes.Count) { $sessoes = @([ordered]@{ id = 'processo'; project = 'Claude'; state = 'running' }) }
  [ordered]@{ running = [bool]$vivo; sessions = [object[]]$sessoes }
}

function Invoke-Tarefa($P, [scriptblock]$Continua) {
  $tarefa = @(Get-ChildItem -LiteralPath $Tarefas -Filter '*.ps1' | Where-Object { (Get-Simples $_.BaseName) -eq (Get-Simples $P.target) })
  if ($tarefa.Count -ne 1) { throw "$($P.target) não é uma tarefa autorizada." }
  $sair = [IO.Path]::GetTempFileName(); $falhas = [IO.Path]::GetTempFileName()
  $programa = (Get-Process -Id $PID).Path
  # Para o PowerShell, as aspas curvas também fecham o texto.
  $caminho = [Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($tarefa[0].FullName)
  $comando = "[Console]::OutputEncoding = New-Object Text.UTF8Encoding; & '$caminho'; if (-not `$?) { exit 1 }"
  $codigo = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($comando))
  $extra = @{}
  if ($NoWindows) { $extra.WindowStyle = 'Hidden' }
  try {
    $corre = Start-Process -FilePath $programa -ArgumentList '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $codigo -PassThru -RedirectStandardOutput $sair -RedirectStandardError $falhas @extra
    $null = $corre.Handle # Sem isto, o PowerShell 5.1 perde o código de saída.
    $limite = [DateTime]::UtcNow.AddSeconds($MAX_TAREFA_S); $parada = $null
    while (-not $corre.WaitForExit(2000)) {
      if ([DateTime]::UtcNow -gt $limite) { $parada = "passou de $MAX_TAREFA_S segundos" } elseif (-not (& $Continua)) { $parada = 'o pedido foi interrompido' }
      if ($parada) {
        if ($NoWindows) { & "$env:windir\System32\taskkill.exe" /T /F /PID $corre.Id | Out-Null } else { $corre.Kill() }
        throw "Parei a tarefa: $parada."
      }
    }
    $texto = [IO.File]::ReadAllText($sair, $Utf8).Trim()
    if ($texto.Length -gt 4000) { $texto = $texto.Substring(0, 4000) + ' [cortado]' }
    if ($corre.ExitCode -ne 0) { throw "A tarefa falhou (código $($corre.ExitCode)). $texto" }
    [ordered]@{ ran = $tarefa[0].BaseName; output = $texto }
  } finally { Remove-Item -LiteralPath $sair, $falhas -ErrorAction SilentlyContinue }
}

function Invoke-Acao([string]$Acao, $P, [scriptblock]$Continua) {
  switch -CaseSensitive ($Acao) {
    'status' { Invoke-Estado; break }
    'health' { Invoke-Saude; break }
    'vitals' { Invoke-Vigia; break }
    'network' { Invoke-Rede $P; break }
    'list' { Invoke-Listar $P; break }
    'read' { Invoke-Ler $P; break }
    'fetch' { Invoke-Trazer $P; break }
    'open' { Invoke-Abrir $P; break }
    'close' { Invoke-Fechar $P; break }
    'sound' { Invoke-Som $P; break }
    'playing' { Invoke-ATocar; break }
    'clipboard' { Invoke-Copiado; break }
    'window' { Invoke-Janela $P; break }
    'app_volume' { Invoke-SomDe $P; break }
    'lock' { Initialize-Janelas; if (-not [Astro.Janelas]::LockWorkStation()) { throw 'O Windows não bloqueou a tela.' }; [ordered]@{ locked = $true }; break }
    'write' { Invoke-Escrever $P; break }
    'mkdir' { Invoke-Pasta $P; break }
    'claude' { Invoke-Claude; break }
    'save' { Invoke-Guardar $P; break }
    'mirror' { Invoke-Copia $P; break }
    'move' { Invoke-Mover $P; break }
    'recycle' { Invoke-Reciclar $P; break }
    'run' { Invoke-Tarefa $P $Continua; break }
    'suspend' { Initialize-Janelas; $script:Depois = { [Astro.Janelas]::SetSuspendState($false, $false, $false) | Out-Null }; [ordered]@{ suspending = $true }; break }
    # Sem espera marcada, o Windows não força: quem tiver trabalho por guardar é avisado no ecrã.
    'restart' { $script:Depois = { & "$env:windir\System32\shutdown.exe" /r /t 0 }; [ordered]@{ restarting = $true }; break }
    'shutdown' { $script:Depois = { & "$env:windir\System32\shutdown.exe" /s /t 0 }; [ordered]@{ shutting_down = $true }; break }
    default { throw 'O agente deste PC não conhece essa ação. Pode precisar de ser atualizado.' }
  }
}

# --- A ligação ao ASTRO -------------------------------------------------------

function New-Cliente {
  $cliente = New-Object Net.Http.HttpClient
  $cliente.Timeout = [TimeSpan]::FromSeconds(45)
  $cliente
}

function Send-Pedido($Cliente, [string]$Url, $Corpo, [hashtable]$Cabecalhos) {
  $pedido = New-Object Net.Http.HttpRequestMessage ([Net.Http.HttpMethod]::Post), $Url
  foreach ($nome in $Cabecalhos.Keys) { $null = $pedido.Headers.TryAddWithoutValidation($nome, $Cabecalhos[$nome]) }
  $pedido.Content = New-Object Net.Http.ByteArrayContent (, $Utf8.GetBytes((ConvertTo-Json $Corpo -Depth 8 -Compress)))
  $resposta = $Cliente.SendAsync($pedido).GetAwaiter().GetResult()
  try {
    $texto = $Utf8.GetString($resposta.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
    [pscustomobject]@{ Estado = [int]$resposta.StatusCode; Corpo = $(if ($resposta.StatusCode -eq 200 -and $texto) { $texto | ConvertFrom-Json }) }
  } finally { $resposta.Dispose(); $pedido.Dispose() }
}

# --- A ilha no topo do ecrã ---------------------------------------------------

function New-Ilha {
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
  if (-not ('Astro.Topo' -as [type])) {
    Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace Astro {
  public static class Topo {
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr z, int x, int y, int l, int a, uint f);
    [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int e);
    // Os cliques passam através dela (0x20), não aparece no Alt+Tab (0x80) e nunca fica com o foco (0x08000000).
    public static void Soltar(IntPtr h) { SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x20 | 0x80 | 0x08000000); }
    public static bool Solta(IntPtr h) { return (GetWindowLong(h, -20) & 0x080000A0) == 0x080000A0; }
    public static void Subir(IntPtr h) { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0013); }
    // Um jogo em ecrã completo exclusivo ou uma apresentação.
    public static bool Ocupado() { int e; return SHQueryUserNotificationState(out e) == 0 && (e == 3 || e == 4); }
  }
}
'@
  }
  $janela = [Windows.Markup.XamlReader]::Parse(@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Title="ASTRO na tela" WindowStyle="None" AllowsTransparency="True" Background="Transparent" Topmost="True" ShowInTaskbar="False"
  ShowActivated="False" Focusable="False" IsHitTestVisible="False" ResizeMode="NoResize" SizeToContent="WidthAndHeight" Left="0" Top="-1000">
  <Grid x:Name="Tudo" Opacity="0">
    <Border Margin="28,12,28,32" CornerRadius="32" Background="#070506">
      <Border.Effect><DropShadowEffect BlurRadius="24" ShadowDepth="5" Direction="270" Opacity="0.5" Color="Black"/></Border.Effect>
    </Border>
    <Border Margin="28,12,28,32" CornerRadius="32" Background="#070506" BorderBrush="#2A2220" BorderThickness="1" Padding="7,6,26,6" MinHeight="64">
      <StackPanel Orientation="Horizontal">
        <Image x:Name="Eclipse" Width="50" Height="50" RenderTransformOrigin="0.5,0.5" RenderOptions.BitmapScalingMode="HighQuality">
          <Image.Clip><EllipseGeometry Center="25,25" RadiusX="25" RadiusY="25"/></Image.Clip>
          <Image.RenderTransform><TransformGroup><ScaleTransform x:Name="Escala"/><RotateTransform x:Name="Volta"/></TransformGroup></Image.RenderTransform>
        </Image>
        <TextBlock x:Name="Texto" Margin="13,0,0,1" VerticalAlignment="Center" MaxWidth="400" MaxHeight="42" LineHeight="21" LineStackingStrategy="BlockLineHeight"
          FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="15" Foreground="#F6F1EE" TextWrapping="Wrap" TextTrimming="CharacterEllipsis"/>
      </StackPanel>
    </Border>
  </Grid>
</Window>
'@)
  $imagem = New-Object Windows.Media.Imaging.BitmapImage
  $imagem.BeginInit()
  $imagem.CacheOption = 'OnLoad'
  $imagem.StreamSource = New-Object IO.MemoryStream (, [Convert]::FromBase64String('/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAQDAwQDAwQEBAQFBQQFBwsHBwYGBw4KCggLEA4RERAOEA8SFBoWEhMYEw8QFh8XGBsbHR0dERYgIh8cIhocHRz/2wBDAQUFBQcGBw0HBw0cEhASHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBz/wAARCACAAIADASIAAhEBAxEB/8QAHQAAAQQDAQEAAAAAAAAAAAAAAAQGBwgCAwUBCf/EAD0QAAEDAwEFBgMECAcBAAAAAAEAAgMEBREGBxIhMVEIEyJBYXEUgZEyM7HBFSNCUmKSobIWFxgkQ1Nygv/EABgBAAMBAQAAAAAAAAAAAAAAAAECAwAE/8QAIhEAAwACAgICAwEAAAAAAAAAAAECAxEhMQQSQVETIkJS/9oADAMBAAIRAxEAPwChaEIWGBCEqgoy85fkeiwUm+hM1pecAZW5tM48zhdSOjIAw3AS+K0yPLSGEgpHaKzhbOJHRNJ4gldGmtbZD90D8k5aDS09QfDG4448k/LDs6qZpg0wni3PJK730XnCp5oiOW0Na0nuh9EkfaozyaW+yn+7bL6mKhMjYiSSBwCaL9CVTZHAwuw3nwQVNdmeKa6Imls8g+7cD6HgkMsEkBxIxzT6jmpQfpyU1BjEZJzhLJtKZhLJYQ5mOIITfkJvx2Q+hOq9aPlpd6SkDntHExHmPbqmqRg4PNOns56ly9MEIQiAEISujpHTePHDyWb0FJt6RlSU/iBcOPl6JxUdpkmw5jcrTbrc+SVrS3mp72XaCNzkYZI8s6EclGnt6R2RCid0MvTWgp7ywd3ESfZPpukbBpG3mbU9yp7e3G8xshy9/s0cT9Fz9pG2S1aDnnsmiO5qLmwllRXlu9FC4cwwcnO9eQ9VW+6XevvtfNX3Krmq6yY5fNM8ucfmfwTLH9k78h/yTzV7b9JWJ7o7HYam4kDd76qcIWH1DRkn54XP/wBUF+ikBpLDZoQBgAte7h/MoKWTU6lHO7pvksFT9q7UJY2OrsFmnjByQGvYf7indp/tH6OurXQX/T9VbJJOHxFM4Txj3HBwHtlVTalEbUfVG9mXn0npTTOrmy3GxXKluEQ4lsTvGzP7zTxHzC06o0I2khduR8fZU/03eLlp65Q3G01s9FWxHLJoHlrh6eo9FcHZRthh18yCzarZFBdXYbFWMbuxz+jh+y715H0U3BWcr3si2u0lI3eeY8NCjDWGhnyiWsoosTt4vYP+T29fxV7dRbPWvhO7GGxtHRQLrOyNo3vjiZho8+qXmWW3ORFPyCDg8ChPPXWnvgah1dCzEcjv1jR5O6/P8fdMxVT2clS5emZMYZHho5lOa10+HMAHALkWmn72RzyMgcAn9p21CedmOBJU7r4Orx4/oknZ/oenv5ZluHdEbbdoP+A6F2ibBOWXKRg+Pq4zh0TCPugepHM+Q4eae9BcKfZzoe56jlY3vaWL9S08pJXcGDHuf6Km1yuNVd7hVV9dM+esqpHSyyvOS9xOSU0T8k82Rt6Eq9C8XoVGc7PVk3ksVk0oGRtbySiIpM0rdG7CJjsUTgHBSroOup6SqiklA3WkKIqeTdIJXbpLs6EDdJGEGE+g2g9qFu1RG3T083+97vMDnH7wAcW56gf0TY1/p6NjZZCFTei1jX2mvpa+jqHRVdLI2WJ48nA5Ct7d9bx6y0JbtQUcYBrocyNHHu5Bwe35EFJS4KY298Fb9ZUkThPBIBuPBBCgupgdS1EkLubDjPX1Uz6pfNJPI5+ck+aizUEG7O2UfteEoYyvkL5N9jZuxsOD4jngpd0RSsnqIg7cOT+1wTD0xaviIKYkfaaCp80Fo2OR0by97fZI+WXTUY+Rk9pK8uorNpzTkJLY5N6tmaDnOPCz8XquimbtNtNPtIZR75c2moIGjPrl35qGVeejgrsEBCEQGSAcFeAr1AU2A+a2tOOKTtOFsBwiEVNlK3smI80hDlkH4WMLzUEjmrMdmXUbbhpfU2m6kCT4Rza6nB44DvC8e2Qw/MqrO+pw7K1SBtFrKV7iI6m2zA49C0/klfQ0vk3bQA5tdMAzdGeSiK9t3oH55tIKsPtTtFLHVyvY55JPmoCvcIbHMAOQKlPD0dmRe0bR1NMVlQyCmEbjgNACsRs5rbhI6MF/h9SqyaZke+Bga7AaSOanbZ4XieMmVx9kOqGf7YtjB7UdPJFtPM0hz8RQQPB9gW/koWVku1RYnui01qBgzGWPopXDycPE3PuC76KtqvPRwvsEIQmAAWSxRlABkvQ7C8QgAzBBWWSFqRk9Udh2bd4qZuzI142h1FSCMQW6Yknlx3R+ahTJ6qfOz9RPtdj1PqKVg3JGsoYS7zP23/TwfVLT4Gjl6OxtK1A+SsmaQzAJ5KErvV94yX1BTs1dcjU1cruIyeqYFfJljhnmVKFt7OzK/WfVCvTVaKaeSN2MO8Qz1Ur6a1I+CRga7dCg6KQwyNe3m05Txs9aS5jt7wnija52Dx72vRlnLpambS9A3KxAh9ZIwS0xJ+zM3i32zxHzVL54JaWeSCeN0c0Tix7HjDmuBwQR1VrdnGpxSyxRsdxJHFcbtEbJHzRP15ZI+8jlwbnTsHGN3/cPQ+fQ8fMpoojmj1ZWdCEKpEEIQsYF7leIQAZZQsULaNo301NNW1MNNTxPlnmeGRxsGXOcTgABWpulLTaC0HbdMOAFTAzfqHsP2pXcXe/Hh8k3NhmzSWx0LdoF7hLQwH9G0zxgu4ffEHy/d+vRI9oeqGXqplfnjlSyP4Onx452yMr1PvzPIdkZTXq37zw3pxXWrpcF7ieAXCe4vcXHmUYXAM9bZ4l9urTA4MJ8JPBIEJmtkZpy9okrT2pHW+Vjmuw4easTs62jCoAgqCHxvG65rxkPB8iFTukrC0hrjx/FPrTeoJLfIxzXkEclJpyztTnKtPskna52d2SPkvuhGCWKTL57SD4oj1i6j+HmPLPJVsmhkpppIZo3xyxuLXseMOaRzBHkrX6X2jyQbr5ZSceqcF4s+j9prBJe7cw1r+Aq4D3cw/8Aoc/mCnmznvC5KWoVjb72VpN8yaf1JBLEeLYa9hY8em83IP0CalT2ZNoEEgZFSUFRnkYqxgz/ADYT+yJaZDqFLzuzVr6HdNVSUFM1xxvSVjD/AG5Tks/ZobC5suodRwRwtwXQ0LN55H/p2APoVvZG9WQDT081XPHBBE+WeVwayONpc5xPIADmVYfZ5sGbYhDf9exCJjcPp7W48XHmDL0H8P16KRLNTaM2ZxF1gt0bK5ox8ZOe8md18R5fLCbGttov6eont3/F58eaSr+i0YW2LtebUvjGPp4iGxAboa3gGjoB0UA3mu7+d72u5rTdLnJJI4OcSm/U1jjlrTx69Eky3yy1XONaRhW1HeO3ByHNJEIVjjb29ghCFgAl9HcXQOAeSW9eiQIQa2GacvaHrR3lx3d1+W+if+m9TPhkYS84b6qDo5nwu3mOLT6LtUOpZaYbr4w4dWnCm4fwdceQmtWWK/zEla9gEnM55pyU20cvuULTJ4QAOarC3U0UkjXF7mY8nBdSl1PE2rbJ8SwDqXYS/sh/XFXRYXWWvi+mDWScWuzzUeVGuppow0yniC08UwbtqmKoDh8Sx3s7Kbcl9YCcPc7jngFtNhX44Wh53XUks7TmQ5Ca1RdnAuJfhq41Rd3yk7jcZ8yVz3yOkOXOJKZR9kr8j/IqrK3v3Hc4DqkaEKiWjlbbe2CEIRAf/9k='))
  $imagem.EndInit()
  $janela.FindName('Eclipse').Source = $imagem
  $punho = (New-Object Windows.Interop.WindowInteropHelper $janela).EnsureHandle()
  [Astro.Topo]::Soltar($punho)
  # Ao centro, em cima, no monitor principal. A largura muda com o texto.
  $janela.add_SizeChanged({
      $area = [Windows.SystemParameters]::WorkArea
      $this.Left = $area.Left + ($area.Width - $this.ActualWidth) / 2
      $this.Top = $area.Top
    })
  @{ Janela = $janela; Punho = $punho; Tudo = $janela.FindName('Tudo'); Eclipse = $janela.FindName('Eclipse'); Texto = $janela.FindName('Texto')
    Escala = $janela.FindName('Escala'); Volta = $janela.FindName('Volta'); Modo = ''; Esconder = $null; Fechar = $null }
}

function New-Movimento([double]$De, [double]$Ate, [int]$Ms, [switch]$Vaivem, [switch]$Sempre) {
  $um = New-Object Windows.Media.Animation.DoubleAnimation $De, $Ate, ([Windows.Duration][TimeSpan]::FromMilliseconds($Ms))
  $um.AutoReverse = [bool]$Vaivem
  if ($Sempre) { $um.RepeatBehavior = [Windows.Media.Animation.RepeatBehavior]::Forever }
  $um
}

function Set-Ilha($Ilha, [string]$Modo, [string]$Texto) {
  $agora = [DateTime]::UtcNow
  if (-not $Modo -or [Astro.Topo]::Ocupado()) {
    # A resposta fica o tempo de se acabar de ler.
    if ($Ilha.Modo -and -not $Ilha.Esconder) { $Ilha.Esconder = $agora.AddMilliseconds($(if ($Modo) { 0 } elseif ($Ilha.Modo -ceq 'speaking') { 3000 } else { 400 })) }
    return
  }
  $Ilha.Esconder = $null
  $Ilha.Texto.Text = $Texto
  $Ilha.Texto.Opacity = $(if ($Modo -ceq 'thinking') { 0.72 } else { 1 })
  if ($Modo -ceq $Ilha.Modo) { return }
  $fundo = [Windows.UIElement]::OpacityProperty
  if (-not $Ilha.Modo) {
    $Ilha.Fechar = $null
    $Ilha.Janela.Show()
    [Astro.Topo]::Subir($Ilha.Punho)
    $Ilha.Tudo.BeginAnimation($fundo, (New-Movimento $Ilha.Tudo.Opacity 1 180))
  }
  $Ilha.Modo = $Modo
  $tamanho = switch -CaseSensitive ($Modo) { 'speaking' { New-Movimento 1 1.1 420 -Vaivem -Sempre } 'hearing' { New-Movimento 1 1.05 900 -Vaivem -Sempre } default { $null } }
  $Ilha.Escala.BeginAnimation([Windows.Media.ScaleTransform]::ScaleXProperty, $tamanho)
  $Ilha.Escala.BeginAnimation([Windows.Media.ScaleTransform]::ScaleYProperty, $tamanho)
  $Ilha.Volta.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $(if ($Modo -ceq 'thinking') { New-Movimento 0 360 2200 -Sempre }))
  $Ilha.Eclipse.BeginAnimation($fundo, $(if ($Modo -ceq 'asks') { New-Movimento 1 0.55 700 -Vaivem -Sempre }))
}

# O que depende do tempo: apagar-se devagar e, depois, sair do ecrã.
function Update-Ilha($Ilha) {
  $agora = [DateTime]::UtcNow
  if ($Ilha.Esconder -and $agora -ge $Ilha.Esconder) {
    $Ilha.Esconder = $null; $Ilha.Modo = ''; $Ilha.Fechar = $agora.AddMilliseconds(300)
    $Ilha.Tudo.BeginAnimation([Windows.UIElement]::OpacityProperty, (New-Movimento 1 0 250))
  } elseif ($Ilha.Fechar -and $agora -ge $Ilha.Fechar) {
    $Ilha.Fechar = $null
    foreach ($p in 'ScaleX', 'ScaleY') { $Ilha.Escala.BeginAnimation([Windows.Media.ScaleTransform]::"$($p)Property", $null) }
    $Ilha.Volta.BeginAnimation([Windows.Media.RotateTransform]::AngleProperty, $null)
    $Ilha.Janela.Hide()
  }
}

# Pergunta ao ASTRO o que mostrar. A resposta só vem quando muda, ou ao fim de 25 segundos.
function Step-Ilha($E) {
  Update-Ilha $E.Ilha
  if ($E.Pedido) {
    if (-not $E.Pedido.IsCompleted) { return }
    $pedido = $E.Pedido; $E.Pedido = $null
    try {
      $resposta = $pedido.GetAwaiter().GetResult()
      try {
        if ([int]$resposta.StatusCode -ne 200) { throw "O ASTRO respondeu $([int]$resposta.StatusCode)." }
        $veio = [Text.Encoding]::UTF8.GetString($resposta.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()) | ConvertFrom-Json
      } finally { $resposta.Dispose() }
      $E.V = [string]$veio.v; $E.Falhas = 0
      Set-Ilha $E.Ilha ([string]$veio.mode) ([string]$veio.text)
    } catch {
      # Sem rede, com o ASTRO a reiniciar ou por atualizar.
      $E.Falhas = [math]::Min(5, $E.Falhas + 1)
      $E.Quando = [DateTime]::UtcNow.AddSeconds([math]::Min(60, [math]::Pow(2, $E.Falhas + 1)))
      Set-Ilha $E.Ilha '' ''
    }
  }
  if ([DateTime]::UtcNow -lt $E.Quando) { return }
  $novo = New-Object Net.Http.HttpRequestMessage ([Net.Http.HttpMethod]::Post), "$($E.Endereco)pc/ilha"
  foreach ($nome in $E.Cabecalhos.Keys) { $null = $novo.Headers.TryAddWithoutValidation($nome, $E.Cabecalhos[$nome]) }
  $novo.Content = New-Object Net.Http.StringContent (ConvertTo-Json @{ v = $E.V } -Compress)
  $E.Pedido = $E.Cliente.SendAsync($novo)
}

function Watch-Ilha([string]$Endereco, [hashtable]$Cabecalhos) {
  $global:AstroIlha = @{ Ilha = New-Ilha; Cliente = New-Cliente; Endereco = $Endereco; Cabecalhos = $Cabecalhos; V = ''; Pedido = $null; Falhas = 0; Quando = [DateTime]::MinValue }
  $relogio = New-Object Windows.Threading.DispatcherTimer
  $relogio.Interval = [TimeSpan]::FromMilliseconds(80)
  $relogio.add_Tick({ Step-Ilha $global:AstroIlha })
  $relogio.Start()
  [Windows.Threading.Dispatcher]::Run()
}

# Num fio à parte: o agente cumpre uma ordem de cada vez, e a ilha não pode esperar por ele.
function Open-Ilha([string]$Endereco, [hashtable]$Cabecalhos) {
  $espaco = [Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace()
  $espaco.ApartmentState = 'STA'; $espaco.ThreadOptions = 'ReuseThread'
  $espaco.Open()
  $quem = [PowerShell]::Create()
  $quem.Runspace = $espaco
  $guiao = "`$ErrorActionPreference = 'Stop'; Set-StrictMode -Version 2; Add-Type -AssemblyName System.Net.Http`n"
  foreach ($nome in 'New-Cliente', 'New-Ilha', 'New-Movimento', 'Set-Ilha', 'Update-Ilha', 'Step-Ilha', 'Watch-Ilha') { $guiao += "function $nome {$((Get-Item "function:$nome").Definition)}`n" }
  $null = $quem.AddScript("param(`$Endereco, `$Cabecalhos)`n$guiao`nWatch-Ilha `$Endereco `$Cabecalhos").AddArgument($Endereco).AddArgument($Cabecalhos)
  @{ Quem = $quem; Vez = $quem.BeginInvoke() }
}

function Wait-Ilha($Ilha, [int]$Ms) {
  $quadro = New-Object Windows.Threading.DispatcherFrame
  $fim = [DateTime]::UtcNow.AddMilliseconds($Ms)
  $relogio = New-Object Windows.Threading.DispatcherTimer
  $relogio.Interval = [TimeSpan]::FromMilliseconds(40)
  $global:AstroEspera = @{ Ilha = $Ilha; Quadro = $quadro; Fim = $fim }
  $relogio.add_Tick({ Update-Ilha $global:AstroEspera.Ilha; if ([DateTime]::UtcNow -ge $global:AstroEspera.Fim) { $this.Stop(); $global:AstroEspera.Quadro.Continue = $false } })
  $relogio.Start()
  [Windows.Threading.Dispatcher]::PushFrame($quadro)
}

# Mostra a ilha em cada estado, sem falar com o ASTRO. Com -Imagens, guarda o que desenhou e diz as medidas.
function Show-Ilha([string]$Pasta) {
  $ilha = New-Ilha
  $casos = @(
    @('hearing', 'Ouvindo…'), @('thinking', '“O que eu tenho hoje?”'), @('speaking', 'O senhor tem dentista às 15h. Amanhã o dia está livre.'),
    @('asks', 'Diga “eu autorizo” ou “eu recuso”'),
    @('speaking', 'Uma frase comprida, daquelas que não cabem em duas linhas, tem de acabar em reticências, em vez de tapar metade da tela a quem está trabalhando no computador.')
  )
  $medidas = @(foreach ($i in 0..($casos.Count - 1)) {
      Set-Ilha $ilha $casos[$i][0] $casos[$i][1]
      Wait-Ilha $ilha $(if ($Pasta) { 500 } else { 2500 })
      $area = [Windows.SystemParameters]::WorkArea; $j = $ilha.Janela
      $canto = $null
      if ($Pasta) {
        $foto = New-Object Windows.Media.Imaging.RenderTargetBitmap ([int]($j.ActualWidth * 2)), ([int]($j.ActualHeight * 2)), 192, 192, ([Windows.Media.PixelFormats]::Pbgra32)
        $foto.Render($ilha.Tudo)
        # Onde estaria o canto da imagem, fora da cápsula: só pode haver sombra.
        $cor = New-Object byte[] 4
        $foto.CopyPixels((New-Object Windows.Int32Rect 73, 39, 1, 1), $cor, 4, 0)
        $canto = $cor[3]
        $png = New-Object Windows.Media.Imaging.PngBitmapEncoder
        $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($foto))
        $ficheiro = [IO.File]::Create((Join-Path $Pasta "ilha-$($i + 1)-$($casos[$i][0]).png"))
        try { $png.Save($ficheiro) } finally { $ficheiro.Dispose() }
      }
      [ordered]@{
        modo = $casos[$i][0]; visivel = $j.IsVisible; ativa = $j.IsActive; solta = [Astro.Topo]::Solta($ilha.Punho); largura = [math]::Round($j.ActualWidth); altura = [math]::Round($j.ActualHeight)
        topo = $j.Top - $area.Top; canto = $canto; desvio = [math]::Round(($j.Left + $j.ActualWidth / 2) - ($area.Left + $area.Width / 2), 1)
      }
    })
  Set-Ilha $ilha '' ''
  Wait-Ilha $ilha 3600
  ConvertTo-Json @{ estados = [object[]]$medidas; escondida = -not $ilha.Janela.IsVisible } -Depth 4 -Compress
  $ilha.Janela.Close()
}

# --- A janela flutuante e os atalhos ------------------------------------------

function New-Janela {
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
  if (-not ('Astro.Solta' -as [type])) {
    Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace Astro {
  public static class Solta {
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
    [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr z, int x, int y, int l, int a, uint f);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
    [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr h, int id);
    // Não aparece no Alt+Tab (0x80) e nunca fica com o foco (0x08000000). Os cliques ficam, para se poder arrastar.
    public static void Por(IntPtr h) { SetWindowLong(h, -20, GetWindowLong(h, -20) | 0x80 | 0x08000000); }
    public static bool Esta(IntPtr h) { return (GetWindowLong(h, -20) & 0x08000080) == 0x08000080; }
    public static void Subir(IntPtr h) { SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0013); }
  }
}
'@
  }
  $janela = [Windows.Markup.XamlReader]::Parse(@'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Title="ASTRO" WindowStyle="None" AllowsTransparency="True" Background="Transparent" Topmost="True" ShowInTaskbar="False"
  ShowActivated="False" Focusable="False" ResizeMode="NoResize" SizeToContent="WidthAndHeight" Left="40" Top="80">
  <Border CornerRadius="22" Background="#070506" BorderBrush="#2A2220" BorderThickness="1" Padding="14,10,18,10" MinWidth="168">
    <StackPanel>
      <TextBlock x:Name="Nome" Text="ASTRO" FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="13" FontWeight="SemiBold" Foreground="#F6F1EE"/>
      <TextBlock x:Name="Estado" Text="À espera" Margin="0,2,0,0" FontFamily="Segoe UI Variable Text, Segoe UI" FontSize="14" Foreground="#B5A7A3"/>
    </StackPanel>
  </Border>
</Window>
'@)
  $punho = (New-Object Windows.Interop.WindowInteropHelper $janela).EnsureHandle()
  [Astro.Solta]::Por($punho)
  $janela.add_MouseLeftButtonDown({ try { $this.DragMove() } catch { } })
  @{ Janela = $janela; Punho = $punho; Estado = $janela.FindName('Estado') }
}

function Set-Janela($Janela, [string]$Modo, [string]$Texto) {
  $dito = switch -CaseSensitive ($Modo) {
    'hearing' { 'Ouvindo…' }
    'thinking' { 'Pensando…' }
    'speaking' { if ($Texto) { $Texto } else { 'Falando' } }
    'asks' { 'Precisa de você' }
    default { 'À espera' }
  }
  if ($dito.Length -gt 80) { $dito = $dito.Substring(0, 77) + '…' }
  $Janela.Estado.Text = $dito
}

function Read-LugarJanela([string]$Ficheiro) {
  if (-not (Test-Path -LiteralPath $Ficheiro)) { return $null }
  try { [IO.File]::ReadAllText($Ficheiro, $Utf8) | ConvertFrom-Json } catch { $null }
}

function Save-LugarJanela($Janela, [string]$Ficheiro) {
  $area = [Windows.SystemParameters]::WorkArea
  $x = [math]::Max($area.Left, [math]::Min($Janela.Janela.Left, $area.Right - 80))
  $y = [math]::Max($area.Top, [math]::Min($Janela.Janela.Top, $area.Bottom - 40))
  [IO.File]::WriteAllText($Ficheiro, (ConvertTo-Json @{ left = [int]$x; top = [int]$y } -Compress), $Utf8)
}

function Test-AstroAberto {
  $perfil = Join-Path $env:LOCALAPPDATA 'ASTRO\navegador'
  foreach ($nome in 'msedge', 'chrome') {
    foreach ($um in @(Get-Process -Name $nome -ErrorAction SilentlyContinue)) {
      if ($um.MainWindowHandle -eq [IntPtr]::Zero) { continue }
      try {
        $linha = (Get-CimInstance Win32_Process -Filter "ProcessId=$($um.Id)").CommandLine
        if ($linha -and $linha.Contains($perfil)) { return $um }
      } catch { }
    }
  }
  $null
}

function Open-Astro([string]$Endereco, [switch]$Frente) {
  $url = $null
  if (-not [Uri]::TryCreate($Endereco, 'Absolute', [ref]$url) -or $url.Scheme -ne 'https') { return }
  $perfil = Join-Path $env:LOCALAPPDATA 'ASTRO\navegador'
  $aberto = Test-AstroAberto
  if ($aberto) {
    if ($Frente) {
      if (-not ('Astro.Frente' -as [type])) {
        Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
namespace Astro {
  public static class Frente {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  }
}
'@
      }
      [Astro.Frente]::ShowWindow($aberto.MainWindowHandle, 9) | Out-Null
      [Astro.Frente]::SetForegroundWindow($aberto.MainWindowHandle) | Out-Null
    }
    return
  }
  $navegador = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
  ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if (-not $navegador) { return }
  $argumentos = "--app=$Endereco --user-data-dir=`"$perfil`" --autoplay-policy=no-user-gesture-required --no-first-run --no-default-browser-check"
  Start-Process -FilePath $navegador -ArgumentList $argumentos
}

function Send-Atalho($E, [string]$Acao) {
  try { $null = Send-Pedido $E.Cliente "$($E.Endereco)pc/atalho" @{ action = $Acao } $E.Cabecalhos } catch { }
}

function Step-Janela($E) {
  if ($E.Pedido) {
    if (-not $E.Pedido.IsCompleted) { return }
    $pedido = $E.Pedido; $E.Pedido = $null
    try {
      $resposta = $pedido.GetAwaiter().GetResult()
      try {
        if ([int]$resposta.StatusCode -eq 200) {
          $veio = [Text.Encoding]::UTF8.GetString($resposta.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()) | ConvertFrom-Json
          Set-Janela $E.Janela ([string]$veio.mode) ([string]$veio.text)
        }
      } finally { $resposta.Dispose() }
      $E.Falhas = 0
    } catch {
      $E.Falhas = [math]::Min(5, $E.Falhas + 1)
      $E.Quando = [DateTime]::UtcNow.AddSeconds([math]::Min(30, [math]::Pow(2, $E.Falhas)))
    }
  }
  if ([DateTime]::UtcNow -lt $E.Quando) { return }
  $novo = New-Object Net.Http.HttpRequestMessage ([Net.Http.HttpMethod]::Post), "$($E.Endereco)pc/janela"
  foreach ($nome in $E.Cabecalhos.Keys) { $null = $novo.Headers.TryAddWithoutValidation($nome, $E.Cabecalhos[$nome]) }
  $novo.Content = New-Object Net.Http.StringContent '{}'
  $E.Pedido = $E.Cliente.SendAsync($novo)
}

function Watch-Janela([string]$Endereco, [hashtable]$Cabecalhos, [string]$Base, [string]$Pagina) {
  $janela = New-Janela
  $lugar = Read-LugarJanela (Join-Path $Base 'janela.json')
  if ($lugar -and $lugar.left -ne $null) { $janela.Janela.Left = [double]$lugar.left; $janela.Janela.Top = [double]$lugar.top }
  $janela.Janela.Show()
  [Astro.Solta]::Subir($janela.Punho)
  $ficheiro = Join-Path $Base 'janela.json'
  $janela.Janela.add_LocationChanged({ Save-LugarJanela $janela $ficheiro }.GetNewClosure())
  # Ctrl+Alt+A abre, Ctrl+Alt+Espaço fala, Ctrl+Alt+P pára. 0x0003 = Ctrl+Alt.
  $null = [Astro.Solta]::RegisterHotKey($janela.Punho, 1, 0x0003, 0x41)
  $null = [Astro.Solta]::RegisterHotKey($janela.Punho, 2, 0x0003, 0x20)
  $null = [Astro.Solta]::RegisterHotKey($janela.Punho, 3, 0x0003, 0x50)
  $fonte = [Windows.Interop.HwndSource]::FromHwnd($janela.Punho)
  $global:AstroJanela = @{ Janela = $janela; Cliente = New-Cliente; Endereco = $Endereco; Cabecalhos = $Cabecalhos; Pagina = $Pagina; Pedido = $null; Falhas = 0; Quando = [DateTime]::MinValue; Hook = $null }
  if ($fonte) {
    $global:AstroJanela.Hook = {
      param($hwnd, $msg, $wParam, $lParam, [ref]$handled)
      if ($msg -eq 0x0312) {
        $id = $wParam.ToInt32()
        if ($id -eq 1) { Open-Astro $global:AstroJanela.Pagina -Frente; Send-Atalho $global:AstroJanela 'open' }
        elseif ($id -eq 2) {
          if (-not (Test-AstroAberto)) { Open-Astro $global:AstroJanela.Pagina }
          Send-Atalho $global:AstroJanela 'talk'
        }
        elseif ($id -eq 3) { Send-Atalho $global:AstroJanela 'stop' }
        $handled = $true
      }
      [IntPtr]::Zero
    }
    $fonte.AddHook($global:AstroJanela.Hook)
  }
  $relogio = New-Object Windows.Threading.DispatcherTimer
  $relogio.Interval = [TimeSpan]::FromMilliseconds(250)
  $relogio.add_Tick({ Step-Janela $global:AstroJanela })
  $relogio.Start()
  [Windows.Threading.Dispatcher]::Run()
}

function Open-Janela([string]$Endereco, [hashtable]$Cabecalhos, [string]$Base, [string]$Pagina) {
  $espaco = [Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace()
  $espaco.ApartmentState = 'STA'; $espaco.ThreadOptions = 'ReuseThread'
  $espaco.Open()
  $quem = [PowerShell]::Create()
  $quem.Runspace = $espaco
  $guiao = "`$ErrorActionPreference = 'Stop'; Set-StrictMode -Version 2; Add-Type -AssemblyName System.Net.Http; `$Utf8 = New-Object Text.UTF8Encoding `$false; `$NoWindows = `$true`n"
  foreach ($nome in 'New-Cliente', 'Send-Pedido', 'New-Janela', 'Set-Janela', 'Read-LugarJanela', 'Save-LugarJanela', 'Test-AstroAberto', 'Open-Astro', 'Send-Atalho', 'Step-Janela', 'Watch-Janela') {
    $guiao += "function $nome {$((Get-Item "function:$nome").Definition)}`n"
  }
  $null = $quem.AddScript("param(`$Endereco, `$Cabecalhos, `$Base, `$Pagina)`n$guiao`nWatch-Janela `$Endereco `$Cabecalhos `$Base `$Pagina").AddArgument($Endereco).AddArgument($Cabecalhos).AddArgument($Base).AddArgument($Pagina)
  @{ Quem = $quem; Vez = $quem.BeginInvoke() }
}

function Show-Janela {
  $janela = New-Janela
  $janela.Janela.Show()
  [Astro.Solta]::Subir($janela.Punho)
  $quadro = New-Object Windows.Threading.DispatcherFrame
  $relogio = New-Object Windows.Threading.DispatcherTimer
  $relogio.Interval = [TimeSpan]::FromMilliseconds(400)
  $relogio.add_Tick({ $this.Stop(); $quadro.Continue = $false })
  $relogio.Start()
  [Windows.Threading.Dispatcher]::PushFrame($quadro)
  $j = $janela.Janela
  ConvertTo-Json @{ visivel = $j.IsVisible; ativa = $j.IsActive; solta = [Astro.Solta]::Esta($janela.Punho); largura = [math]::Round($j.ActualWidth); altura = [math]::Round($j.ActualHeight) } -Compress
  $janela.Janela.Close()
}

function Start-Agente {
  $novo = $false
  $unico = New-Object Threading.Mutex $true, "ASTRO.PC.$(($Base -replace '[^\w]', '_'))", ([ref]$novo)
  if (-not $novo) { Write-Host 'O agente já está aberto.'; return }
  $credencial = Import-Clixml -LiteralPath $Acesso
  $endereco = $credencial.UserName
  $cabecalhos = @{ Authorization = "Bearer $($credencial.GetNetworkCredential().Password)" }
  $null = Read-Autorizado
  $cliente = New-Cliente
  Write-Registo 'Agente aberto.'
  $espera = 0; $resposta = $null
  # Sem a ilha, o agente faz o resto na mesma.
  $ilha = if ($NoWindows) { try { Open-Ilha $endereco $cabecalhos } catch { Write-Registo "Não consegui abrir a ilha: $($_.Exception.GetBaseException().Message)" } }
  $janela = if ($NoWindows) { try { Open-Janela $endereco $cabecalhos $Base $endereco } catch { Write-Registo "Não consegui abrir a janela: $($_.Exception.GetBaseException().Message)" } }
  try {
    while ($true) {
      if ($ilha -and $ilha.Vez.IsCompleted) {
        $razao = try { $null = $ilha.Quem.EndInvoke($ilha.Vez); 'acabou' } catch { $_.Exception.GetBaseException().Message }
        Write-Registo "A ilha fechou-se: $razao"
        $ilha = $null
      }
      if ($janela -and $janela.Vez.IsCompleted) {
        $razao = try { $null = $janela.Quem.EndInvoke($janela.Vez); 'acabou' } catch { $_.Exception.GetBaseException().Message }
        Write-Registo "A janela fechou-se: $razao"
        $janela = $null
      }
      try {
        $sair = $null -ne $script:Depois
        $veio = Send-Pedido $cliente "$($endereco)pc/esperar" @{ answer = $resposta; leaving = $sair } $cabecalhos
      } catch {
        # Sem rede ou com o ASTRO a reiniciar. O resultado fica guardado e segue na próxima.
        if (-not $espera) { Write-Registo "Sem ligação ao ASTRO: $($_.Exception.GetBaseException().Message)" }
        $veio = $null
      }
      if ($null -ne $script:Depois -and ($veio -or $espera -gt 10)) {
        $fazer = $script:Depois; $script:Depois = $null
        if ($veio) { & $fazer }
      }
      if ($veio -and $veio.Estado -eq 401) { Write-Registo 'O ASTRO já não reconhece este PC. Instala outra vez.'; return }
      if (-not $veio -or $veio.Estado -notin 200, 204) {
        $espera = [math]::Min(60, [math]::Max(3, $espera * 2))
        Start-Sleep -Seconds $espera
        continue
      }
      if ($espera) { Write-Registo 'Ligação ao ASTRO de volta.' }
      $espera = 0; $resposta = $null
      if ($veio.Estado -eq 204 -or -not $veio.Corpo) { continue }
      $ordem = $veio.Corpo
      $continua = {
        try { (Send-Pedido $cliente "$($endereco)pc/continuar" @{ id = $ordem.id } $cabecalhos).Estado -eq 204 } catch { $false }
      }
      $alvo = @('path', 'to', 'target', 'search' | ForEach-Object { Get-Campo $ordem.params $_ } | Where-Object { $_ }) -join ' -> '
      try {
        $feito = @(Invoke-Acao $ordem.action $ordem.params $continua)[-1]
        $resposta = @{ id = $ordem.id; ok = $true; result = $feito }
        # De poucos em poucos minutos, ou a cada pedaço de um documento, encheria o registo.
        $calado = $ordem.action -cin 'vitals', 'network', 'claude' -or ($ordem.action -ceq 'fetch' -and $ordem.params.offset) -or ($ordem.action -ceq 'save' -and -not $feito.Contains('created'))
        if (-not $calado) { Write-Registo "Feito: $($ordem.action) $alvo" }
      } catch {
        $script:Depois = $null
        $resposta = @{ id = $ordem.id; ok = $false; error = $_.Exception.GetBaseException().Message }
        Write-Registo "Recusado ou falhado: $($ordem.action) $alvo ($($resposta.error))"
      }
    }
  } finally { $cliente.Dispose(); $unico.ReleaseMutex(); Write-Registo 'Agente fechado.' }
}

# --- Instalar -----------------------------------------------------------------

# O nome do programa, para se saber que janelas são desta aplicação.
function Get-Processos {
  $mapa = @{}
  $consola = New-Object -ComObject WScript.Shell
  foreach ($raiz in [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu')) {
    foreach ($um in @(Get-ChildItem -LiteralPath $raiz -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue)) {
      $atalho = $consola.CreateShortcut($um.FullName)
      $exe = if ($atalho.Arguments -match '--processStart\s+"?([^"\s]+\.exe)') { $Matches[1] } else { $atalho.TargetPath }
      if ($exe -like '*.exe') { $mapa[(Get-Simples $um.BaseName)] = [IO.Path]::GetFileNameWithoutExtension($exe) }
    }
  }
  $mapa
}

function Get-Aplicacoes {
  $processos = Get-Processos
  # Consolas e ferramentas de administração não entram na escolha: abri-las seria um passo para correr comandos.
  $fora = 'powershell|terminal|linha de comandos|command prompt|git (bash|cmd|gui)|\bcmd\b|python|\bidle\b|node\.js|registo|registry|regedit|desinstal|uninstall|teamviewer|anydesk|administrat|visual studio|wsl|ubuntu|\bexecutar\b|^run$|servi[cç]os|services|agendador|scheduler|odbc|iscsi|astro'
  $ids = '\\(cmd|powershell|powershell_ise|regedit|mmc|msconfig|wscript|cscript|mshta)\.exe$|^https?:'
  foreach ($app in @(Get-StartApps | Sort-Object Name -Unique)) {
    if ($app.Name -match $fora -or $app.AppID -match $ids) { continue }
    $uma = [ordered]@{ nome = $app.Name; id = $app.AppID }
    $processo = if ($app.AppID -match '\\([^\\]+)\.exe$') { $Matches[1] } else { $processos[(Get-Simples $app.Name)] }
    if ($app.AppID -eq 'MSEdge') { $processo = 'msedge' }
    if ($app.AppID -eq 'Microsoft.Windows.Explorer') { $processo = 'explorer' }
    if ($processo -and $processo -ne 'steam' -or $app.Name -eq 'Steam') { $uma.processo = $processo }
    [pscustomobject]$uma
  }
}

$HABITUAIS = '^(brave|google chrome|microsoft edge|(mozilla )?firefox|opera.*|calculadora|calculator|calend.rio|calendar|c.mara|camera|claude|chatgpt|discord|spotify|whatsapp|telegram.*|zoom.*|microsoft teams.*|' +
  'word.*|excel.*|powerpoint.*|outlook.*|onenote.*|libreoffice.*|explorador de ficheiros|explorador de arquivos|file explorer|ferramenta de recorte|snipping tool|gravador de (som|voz)|sound recorder|' +
  'rel.gio|clock|bloco de notas|notepad|sticky notes|notas adesivas|paint|fotografias|fotos|photos|media player|vlc.*|obs studio.*|steam|xbox|epic games.*|microsoft store|defini..es|configura..es|settings|gestor de tarefas|task manager)$'

function Save-Lista($Nova) {
  $json = ConvertTo-Json $Nova -Depth 6
  [IO.File]::WriteAllText("$FicheiroLista.novo", $json, $Utf8)
  Move-Item -LiteralPath "$FicheiroLista.novo" $FicheiroLista -Force
}

function New-Lista {
  $transferencias = Join-Path $HOME 'Downloads'
  if ($NoWindows) {
    $guardado = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders').PSObject.Properties['{374DE290-123F-4565-9164-39C4925E467B}']
    if ($guardado) { $transferencias = [Environment]::ExpandEnvironmentVariables($guardado.Value) }
  }
  $pastas = @(
    @{ nome = 'Ambiente de Trabalho'; tambem = @('Desktop', 'Área de Trabalho'); caminho = [Environment]::GetFolderPath('Desktop') }
    @{ nome = 'Documentos'; tambem = @('Documents'); caminho = [Environment]::GetFolderPath('MyDocuments') }
    @{ nome = 'Transferências'; tambem = @('Downloads'); caminho = $transferencias }
    @{ nome = 'Imagens'; tambem = @('Fotos', 'Pictures'); caminho = [Environment]::GetFolderPath('MyPictures') }
    @{ nome = 'Música'; tambem = @('Músicas', 'Music'); caminho = [Environment]::GetFolderPath('MyMusic') }
    @{ nome = 'Vídeos'; tambem = @('Videos'); caminho = [Environment]::GetFolderPath('MyVideos') }
  ) | Where-Object { $_.caminho -and (Test-Path -LiteralPath $_.caminho) }
  $apps = @(if ($NoWindows) { Get-Aplicacoes | Where-Object { $_.nome -match $HABITUAIS -or $_.id -like 'steam://rungameid/*' } })
  $sites = @(
    @{ nome = 'YouTube'; endereco = 'https://www.youtube.com/' }
    @{ nome = 'Gmail'; endereco = 'https://mail.google.com/' }
    @{ nome = 'Google Calendar'; tambem = @('Google Agenda'); endereco = 'https://calendar.google.com/' }
    @{ nome = 'Google Drive'; endereco = 'https://drive.google.com/' }
    @{ nome = 'Google Maps'; endereco = 'https://www.google.com/maps' }
    @{ nome = 'WhatsApp Web'; tambem = @('WhatsApp'); endereco = 'https://web.whatsapp.com/' }
    @{ nome = 'Netflix'; endereco = 'https://www.netflix.com/' }
    @{ nome = 'Spotify Web'; tambem = @('Spotify'); endereco = 'https://open.spotify.com/' }
  )
  Save-Lista ([ordered]@{ pastas = [object[]]$pastas; aplicacoes = [object[]]$apps; sites = [object[]]$sites })
}

function New-Atalho([string]$Onde, [string]$Argumentos, [string]$Descricao) {
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Onde)
  # Pelo conhost, a janela fica mesmo escondida: o Terminal do Windows 11 deixá-la-ia à vista.
  $link.TargetPath = "$env:windir\System32\conhost.exe"
  $link.Arguments = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $Base 'astro-pc.ps1')`" $Argumentos".Trim()
  $link.WindowStyle = 7
  $link.Description = $Descricao
  $link.Save()
}

function Stop-Agente {
  if (-not $NoWindows) { return }
  $guiao = Join-Path $Base 'astro-pc.ps1'
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains($guiao) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

$Programas = [Environment]::GetFolderPath('Programs')
$MenuAutorizar = if ($NoWindows -and $Programas) { Join-Path $Programas 'ASTRO - Autorizar aplicações.lnk' }
$MenuCasa = if ($NoWindows -and $Programas) { Join-Path $Programas 'ASTRO - Esta é a rede de casa.lnk' }

if ($Instalar) {
  $url = $null
  if (-not [Uri]::TryCreate($Endereco, 'Absolute', [ref]$url) -or $url.Scheme -ne 'https' -or $Endereco -match '["\s]' -or $url.AbsolutePath -ne '/astro/') {
    throw 'O endereço tem de ser o que aparece em "sudo astro estado", parecido com https://astro.exemplo.ts.net/astro/'
  }
  [IO.Directory]::CreateDirectory($Tarefas) | Out-Null
  if ([IO.Path]::GetFullPath($PSCommandPath) -ne [IO.Path]::GetFullPath((Join-Path $Base 'astro-pc.ps1'))) {
    Copy-Item -LiteralPath $PSCommandPath (Join-Path $Base 'astro-pc.ps1') -Force
    Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'tarefas') -Filter '*.ps1' -ErrorAction SilentlyContinue | Copy-Item -Destination $Tarefas -Force
  }
  # Ao instalar por cima, as escolhas da pessoa ficam.
  if (-not (Test-Path -LiteralPath $FicheiroLista)) { New-Lista }
  $lista = Read-Autorizado
  if (-not (Get-Campo $lista 'casa') -and -not (Set-Casa)) { Write-Warning 'Não encontrei o router. Em casa, usa o menu Iniciar: ASTRO - Esta é a rede de casa.' }
  $cliente = New-Cliente
  try {
    $nome = ([Environment]::MachineName -replace '[^\w .-]', '-')
    $veio = Send-Pedido $cliente "$($Endereco)pc/registar" @{ name = $nome } @{ Origin = $url.GetLeftPart('Authority') }
  } finally { $cliente.Dispose() }
  if ($veio.Estado -eq 403) { throw 'O ASTRO recusou: este PC tem de estar ligado ao Tailscale com a conta dona do ASTRO.' }
  if ($veio.Estado -ne 200) { throw "O ASTRO não registou este PC (resposta $($veio.Estado)). Pode precisar de ser atualizado." }
  # No Windows, só esta conta neste PC consegue abrir a chave.
  New-Object Management.Automation.PSCredential $Endereco, (ConvertTo-SecureString $veio.Corpo.key -AsPlainText -Force) | Export-Clixml -LiteralPath $Acesso
  if ($SoRegistar) { Write-Host 'Registado.'; return }
  Stop-Agente
  New-Atalho $Atalho '' 'O agente do ASTRO neste PC'
  New-Atalho $MenuAutorizar '-Autorizar' 'Escolhe as aplicações que o ASTRO pode abrir'
  New-Atalho $MenuCasa '-RedeDeCasa' 'Deixa o ASTRO ver os aparelhos desta rede'
  Start-Process -FilePath $Atalho
  Write-Host "Pronto. O ASTRO já pode agir neste PC, só com o que está em $FicheiroLista"
  return
}

if ($Autorizar) {
  $atual = Read-Autorizado
  $agora = @($atual.aplicacoes | ForEach-Object { $_.id })
  $escolha = @(Get-Aplicacoes | Select-Object @{ n = 'Autorizada'; e = { if ($agora -contains $_.id) { 'sim' } else { '' } } }, nome, id, @{ n = 'processo'; e = { Get-Campo $_ 'processo' } } |
      Sort-Object @{ e = 'Autorizada'; Descending = $true }, nome |
      Out-GridView -Title 'Escolhe as aplicações que muda de estado (Ctrl para várias): as autorizadas saem, as outras entram' -PassThru)
  if (-not $escolha.Count) { return }
  $mudam = @($escolha | ForEach-Object { $_.id })
  $ficam = @($atual.aplicacoes | Where-Object { $mudam -notcontains $_.id })
  $entram = @($escolha | Where-Object { $agora -notcontains $_.id } | ForEach-Object {
      $uma = [ordered]@{ nome = $_.nome; id = $_.id }
      if ($_.processo) { $uma.processo = $_.processo }
      [pscustomobject]$uma
    })
  $atual.aplicacoes = [object[]]@($ficam + $entram)
  Save-Lista $atual
  return
}

if ($RedeDeCasa) {
  $texto = if (Set-Casa) { 'Pronto. O ASTRO passa a ver os aparelhos desta rede, e só desta.' } else { 'Não encontrei o router. Confirma que o PC está ligado à rede de casa.' }
  if ($SemJanela) { Write-Host $texto; return }
  $null = (New-Object -ComObject WScript.Shell).Popup($texto, 0, 'ASTRO', 64)
  return
}

if ($VerIlha) {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Show-Ilha $Imagens
  return
}

if ($VerJanela) {
  if (-not $NoWindows) { throw 'Só no Windows.' }
  Show-Janela
  return
}

if ($Remover) {
  Stop-Agente
  @($Atalho, $MenuAutorizar, $MenuCasa) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | ForEach-Object { Remove-Item -LiteralPath $_ }
  if (Test-Path -LiteralPath $Acesso) { Remove-Item -LiteralPath $Acesso }
  Write-Host "Pronto: o ASTRO já não age neste PC. A lista e as tarefas ficaram em $Base"
  return
}

Start-Agente
