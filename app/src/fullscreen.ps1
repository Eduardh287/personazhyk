# Prints "1" or "0" whenever "does the foreground window cover a whole monitor?" changes.
# Passive: asks user32 about window geometry only. Exits when stdin closes (parent quit or crashed).
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class Fullscreen {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public int Flags; }

  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetShellWindow();
  [DllImport("user32.dll")] static extern IntPtr GetDesktopWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, int flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder name, int max);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  // Desktop, taskbar and full-screen shell overlays (Alt+Tab, Task View).
  static readonly string[] Shell = { "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    "MultitaskingViewFrame", "XamlExplorerHostIslandWindow", "ForegroundStaging" };

  public static void Init() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { }
    SetProcessDPIAware();
  }

  public static bool Check() {
    IntPtr w = GetForegroundWindow();
    if (w == IntPtr.Zero || w == GetShellWindow() || w == GetDesktopWindow()) return false;
    var name = new StringBuilder(256);
    GetClassName(w, name, name.Capacity);
    if (Array.IndexOf(Shell, name.ToString()) >= 0) return false;
    // A maximized window with a title bar is not fullscreen, even with an auto-hidden taskbar.
    const int GWL_STYLE = -16, WS_CAPTION = 0x00C00000;
    if (IsZoomed(w) && (GetWindowLong(w, GWL_STYLE) & WS_CAPTION) == WS_CAPTION) return false;
    RECT r;
    var info = new MONITORINFO();
    info.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetWindowRect(w, out r) || !GetMonitorInfo(MonitorFromWindow(w, 2), ref info)) return false;
    RECT m = info.Monitor;
    return r.Left <= m.Left && r.Top <= m.Top && r.Right >= m.Right && r.Bottom >= m.Bottom;
  }
}
'@

[Fullscreen]::Init()
$stdin = [Console]::OpenStandardInput()
$buffer = New-Object byte[] 16
$read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
$last = $false
while ($true) {
  $now = [Fullscreen]::Check()
  if ($now -ne $last) {
    [Console]::Out.WriteLine([int]$now)
    $last = $now
  }
  # The wait doubles as the polling interval.
  if ($read.Wait(700)) {
    if ($read.Result -eq 0) { break }
    $read = $stdin.ReadAsync($buffer, 0, $buffer.Length)
  }
}
