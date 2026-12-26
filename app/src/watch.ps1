# Passive watcher. Prints one JSON line whenever something changes:
#   screens: monitor rectangles, whether something covers each one fully and that window's handle
#   fg:      executable path of the foreground window's process (nothing else about it), its monitor,
#            and whether it is the desktop, another part of the system's shell or the pet's own window
#   windows: rectangles of normal windows, topmost first (no titles, no contents)
#   media:   app id and playback type of media sessions that are playing (no titles)
#   display: does some program ask Windows to keep the screen on (a visible video does)
# Nothing is logged or stored. Exits when stdin closes (parent quit or crashed).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

public static class Watch {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public int Flags; }
  delegate bool WindowProc(IntPtr hWnd, IntPtr data);
  delegate bool MonitorProc(IntPtr monitor, IntPtr dc, ref RECT rect, IntPtr data);

  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, MonitorProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, int flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out RECT value, int size);
  [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowFlag(IntPtr hWnd, int attribute, out int value, int size);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("powrprof.dll")] static extern int CallNtPowerInformation(int level, IntPtr input, int inputSize, out uint output, int outputSize);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  // Desktop, taskbar and full-screen shell overlays (Alt+Tab, Task View).
  static readonly string[] Shell = { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    "MultitaskingViewFrame", "XamlExplorerHostIslandWindow", "ForegroundStaging" };

  const int GWL_STYLE = -16, GWL_EXSTYLE = -20, WS_CAPTION = 0x00C00000;
  const int WS_EX_TOPMOST = 0x8, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x08000000;

  // Windows seen covering a monitor while in front: a game stays one after a click elsewhere.
  static readonly Dictionary<long, bool> Proven = new Dictionary<long, bool>();

  public static void Init() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
    SetProcessDPIAware();
  }

  static string Quote(string s) {
    var b = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < ' ') b.Append(' ');
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
  public static string Text(string s) { return Quote(s); }

  static string Numbers(RECT r) {
    return string.Format(CultureInfo.InvariantCulture, "{0},{1},{2},{3}", r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top);
  }

  static string ExePath(IntPtr window) {
    int pid;
    GetWindowThreadProcessId(window, out pid);
    IntPtr process = OpenProcess(0x1000 /* query limited information */, false, pid);
    if (process == IntPtr.Zero) return "";
    var path = new StringBuilder(1024);
    int size = path.Capacity;
    bool ok = QueryFullProcessImageName(process, 0, path, ref size);
    CloseHandle(process);
    return ok ? path.ToString() : "";
  }

  public static string Look(int ownPid) {
    var monitors = new List<RECT>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr dc, ref RECT rect, IntPtr data) { monitors.Add(rect); return true; }, IntPtr.Zero);
    var full = new bool[monitors.Count];
    var settled = new bool[monitors.Count];
    var cover = new long[monitors.Count];
    var windows = new List<string>();
    IntPtr foreground = GetForegroundWindow(), shell = GetShellWindow();

    EnumWindows(delegate(IntPtr w, IntPtr data) {
      if (w == shell || !IsWindowVisible(w) || IsIconic(w)) return true;
      int pid;
      GetWindowThreadProcessId(w, out pid);
      if (pid == ownPid) return true;
      int cloaked;
      if (DwmGetWindowFlag(w, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      int ex = GetWindowLong(w, GWL_EXSTYLE);
      if ((ex & (WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) != 0) return true; // overlays
      var name = new StringBuilder(256);
      GetClassName(w, name, name.Capacity);
      if (Array.IndexOf(Shell, name.ToString()) >= 0) return true;
      RECT r;
      if (DwmGetWindowAttribute(w, 9 /* visible frame */, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(w, out r)) return true;
      int width = r.Right - r.Left, height = r.Bottom - r.Top;
      if (width < 120 || height < 80) return true;

      // A maximized window with a title bar is not fullscreen, even with an auto-hidden taskbar.
      bool captioned = (GetWindowLong(w, GWL_STYLE) & WS_CAPTION) == WS_CAPTION;
      bool zoomed = IsZoomed(w);
      for (int i = 0; i < monitors.Count; i++) {
        if (settled[i]) continue;
        RECT m = monitors[i];
        RECT outer;
        bool covers = GetWindowRect(w, out outer) && outer.Left <= m.Left && outer.Top <= m.Top && outer.Right >= m.Right && outer.Bottom >= m.Bottom;
        if (covers && !(zoomed && captioned)) {
          // Invisible click catchers are often topmost or layered: trust those only when in front.
          if (w == foreground) Proven[w.ToInt64()] = true;
          if (Proven.ContainsKey(w.ToInt64()) || (ex & (WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW)) == 0) {
            full[i] = settled[i] = true;
            cover[i] = w.ToInt64();
          }
          continue;
        }
        long overlapW = Math.Min(r.Right, m.Right) - Math.Max(r.Left, m.Left);
        long overlapH = Math.Min(r.Bottom, m.Bottom) - Math.Max(r.Top, m.Top);
        bool large = overlapW > 0 && overlapH > 0 && overlapW * overlapH * 100 >= 15L * (m.Right - m.Left) * (m.Bottom - m.Top);
        if (large && (ex & (WS_EX_TOPMOST | WS_EX_TOOLWINDOW)) == 0) settled[i] = true;
      }
      if ((ex & WS_EX_TOOLWINDOW) == 0 && windows.Count < 40)
        windows.Add("[" + w.ToInt64() + "," + Numbers(r) + "," + (zoomed ? "1" : "0") + "]");
      return true;
    }, IntPtr.Zero);

    var screens = new List<string>();
    for (int i = 0; i < monitors.Count; i++) screens.Add("[" + Numbers(monitors[i]) + "," + (full[i] ? "1" : "0") + "," + cover[i] + "]");

    string fg = "null";
    RECT front;
    if (foreground != IntPtr.Zero && GetWindowRect(foreground, out front)) {
      var info = new MONITORINFO();
      info.Size = Marshal.SizeOf(typeof(MONITORINFO));
      if (GetMonitorInfo(MonitorFromWindow(foreground, 2), ref info))
      {
        var kind = new StringBuilder(256);
        GetClassName(foreground, kind, kind.Capacity);
        string name = kind.ToString(), exe = "", where = "";
        int pid;
        GetWindowThreadProcessId(foreground, out pid);
        if (foreground == shell || name == "Progman" || name == "WorkerW") where = "desktop";
        else if (pid == ownPid) where = "own";
        else if (Array.IndexOf(Shell, name) >= 0) where = "shell";
        else {
          exe = ExePath(foreground);
          // Explorer is the taskbar and its menus too: only its folder windows and dialogs are a program.
          if (exe.EndsWith("\\explorer.exe", StringComparison.OrdinalIgnoreCase) && name != "CabinetWClass" && name != "#32770")
            where = "shell";
        }
        fg = "[" + Quote(exe) + "," + Numbers(info.Monitor) + ",\"" + where + "\"]";
      }
    }

    uint state;
    bool display = CallNtPowerInformation(16 /* SystemExecutionState */, IntPtr.Zero, 0, out state, 4) == 0 && (state & 2) != 0;
    return "\"screens\":[" + string.Join(",", screens.ToArray()) + "],\"fg\":" + fg +
      ",\"windows\":[" + string.Join(",", windows.ToArray()) + "],\"display\":" + (display ? "true" : "false");
  }
}
'@

# Media sessions come from a Windows Runtime API. Without it everything else still works.
$manager = $null
$retryAt = [DateTime]::MinValue
function Connect-Media {
  $script:retryAt = [DateTime]::UtcNow.AddSeconds(60)
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $type = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
    $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($type::RequestAsync()))
    if ($task.Wait(5000)) { $script:manager = $task.Result }
  } catch {
    [Console]::Error.WriteLine("media sessions unavailable: $($_.Exception.Message)")
  }
}
Connect-Media

# A failing media service must not take the window watching down with it: ask for it again later.
function Get-Playing {
  if ($null -eq $manager -and [DateTime]::UtcNow -ge $retryAt) { Connect-Media }
  if ($null -eq $manager) { return '' }
  try {
    $items = foreach ($session in $manager.GetSessions()) {
      try {
        $info = $session.GetPlaybackInfo()
        if ("$($info.PlaybackStatus)" -eq 'Playing') {
          "[$([Watch]::Text($session.SourceAppUserModelId)),$([Watch]::Text("$($info.PlaybackType)"))]"
        }
      } catch { } # a session may close while being read
    }
    return (@($items) -join ',')
  } catch {
    [Console]::Error.WriteLine("media sessions failed: $($_.Exception.Message)")
    $script:manager = $null
    return ''
  }
}

[Watch]::Init()
$ownPid = [int]$env:PET_PID
$stdin = [Console]::OpenStandardInput()
$buffer = New-Object byte[] 16
$read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
$last = ''
while ($true) {
  $line = '{' + [Watch]::Look($ownPid) + ',"media":[' + (Get-Playing) + ']}'
  if ($line -cne $last) {
    [Console]::Out.WriteLine($line)
    $last = $line
  }
  # The wait doubles as the polling interval.
  if ($read.Wait(500)) {
    if ($read.Result -eq 0) { break }
    $read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
  }
}
