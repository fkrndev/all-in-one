# Melaporkan setiap jendela konsol baru yang terlihat, sampai dihentikan. Batas waktunya hanya pengaman.
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Consoles {
  delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  public static Dictionary<long, string> Now() {
    var found = new Dictionary<long, string>();
    EnumWindows((w, l) => {
      var c = new StringBuilder(200); GetClassName(w, c, 200); var name = c.ToString();
      if (IsWindowVisible(w) && (name == "ConsoleWindowClass" || name == "CASCADIA_HOSTING_WINDOW_CLASS")) { var t = new StringBuilder(300); GetWindowText(w, t, 300); found[w.ToInt64()] = name + " " + t; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
$known = [Consoles]::Now()
$end = (Get-Date).AddMinutes(3)
[Console]::Out.WriteLine('SIAP'); [Console]::Out.Flush()
while ((Get-Date) -lt $end) {
  $now = [Consoles]::Now()
  foreach ($w in $now.Keys) { if (-not $known.ContainsKey($w)) { $known[$w] = $now[$w]; [Console]::Out.WriteLine("JENDELA " + $now[$w]); [Console]::Out.Flush() } }
  Start-Sleep -Milliseconds 15
}
