# Brings forward the window of the program that runs the process PET_FOCUS_PID (a terminal or VS
# Code), found by walking up its parent processes. No window title or contents are read.
# Prints: ok, many (several windows, none is picked), none or failed.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class Focus {
  delegate bool WindowProc(IntPtr hWnd, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int index);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hWnd, out int pid);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hWnd, int command);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

  public static IntPtr[] Windows(int process) {
    var found = new List<IntPtr>();
    EnumWindows(delegate(IntPtr w, IntPtr data) {
      int pid;
      GetWindowThreadProcessId(w, out pid);
      RECT r;
      if (pid == process && IsWindowVisible(w) && GetWindow(w, 4 /* owner */) == IntPtr.Zero
        && (GetWindowLong(w, -20) & 0x80 /* tool window */) == 0
        && (IsIconic(w) || (GetWindowRect(w, out r) && r.Right - r.Left >= 120 && r.Bottom - r.Top >= 80))) found.Add(w);
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }

  public static bool Bring(IntPtr w) {
    if (IsIconic(w)) ShowWindowAsync(w, 9 /* restore */);
    SwitchToThisWindow(w, true);
    System.Threading.Thread.Sleep(300);
    return GetForegroundWindow() == w;
  }
}
'@

$processes = @{}
Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate | ForEach-Object { $processes[[int]$_.ProcessId] = $_ }
$id = [int]$env:PET_FOCUS_PID
$child = $null
for ($i = 0; $i -lt 10; $i++) {
  $process = $processes[$id]
  # Numbers are used again: a "parent" younger than its child is a stranger with the old number.
  if ($process -and $child -and $process.CreationDate -gt $child.CreationDate) { break }
  $child = $process
  # Explorer started the terminal; its folder windows are not the session's.
  if (-not $process -or $process.Name -eq 'explorer.exe') { break }
  $windows = @([Focus]::Windows($id))
  if ($windows.Count -gt 1) { 'many'; exit }
  if ($windows.Count -eq 1) {
    if ([Focus]::Bring($windows[0])) { 'ok' } else { 'failed' }
    exit
  }
  $id = [int]$process.ParentProcessId
}
'none'
