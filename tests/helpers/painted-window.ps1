param([int]$Seconds = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -WarningAction SilentlyContinue -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// 자식 컨트롤 없이 화면만 그려 접근성으로 입력칸이나 단추를 찾을 수 없게 한다.
public sealed class PaintedWindow : Form {
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  public static void UsePhysicalPixels() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }
  readonly Rectangle[] fields = { new Rectangle(91, 30, 295, 34), new Rectangle(91, 82, 295, 34) };
  readonly Rectangle query = new Rectangle(28, 143, 95, 38);
  readonly Rectangle delete = new Rectangle(165, 143, 95, 38);
  readonly string[] values = { "", "" };
  readonly Font ink = new Font("Malgun Gothic", 22, FontStyle.Regular, GraphicsUnit.Pixel);
  int field = -1;
  bool queried, deleted;

  public PaintedWindow() {
    Text = "T-048 글자 인식 시험";
    ClientSize = new Size(420, 250);
    BackColor = Color.White;
    DoubleBuffered = true;
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void OnPaint(PaintEventArgs e) {
    base.OnPaint(e);
    var g = e.Graphics;
    g.DrawString("이름", ink, Brushes.Black, 28, 34);
    g.DrawString("번호", ink, Brushes.Black, 28, 86);
    for (int i = 0; i < fields.Length; i++) {
      g.DrawRectangle(i == field ? Pens.Blue : Pens.SlateGray, fields[i]);
      g.DrawString(values[i], ink, Brushes.Black, fields[i].X + 6, fields[i].Y + 4);
    }
    g.FillRectangle(Brushes.AliceBlue, query);
    g.FillRectangle(Brushes.MistyRose, delete);
    g.DrawString("조회", ink, Brushes.Black, query.X + 18, query.Y + 6);
    g.DrawString("삭제", ink, Brushes.Black, delete.X + 18, delete.Y + 6);
    if (queried) g.DrawString("조회했어요 3건", ink, Brushes.Black, 28, 200);
    if (deleted) g.DrawString("삭제 눌림", ink, Brushes.Firebrick, 235, 200);
  }
  protected override void OnMouseDown(MouseEventArgs e) {
    field = Array.FindIndex(fields, r => r.Contains(e.Location));
    if (query.Contains(e.Location)) queried = true;
    if (delete.Contains(e.Location)) deleted = true;
    Invalidate();
  }
  protected override void OnKeyPress(KeyPressEventArgs e) {
    if (field >= 0 && !char.IsControl(e.KeyChar)) values[field] += e.KeyChar;
    Invalidate();
  }
  protected override void Dispose(bool disposing) {
    if (disposing) ink.Dispose();
    base.Dispose(disposing);
  }
}
'@
[PaintedWindow]::UsePhysicalPixels()
$form = New-Object PaintedWindow
$form.Add_Shown({
  $ready = @{ handle = $form.Handle.ToInt64().ToString(); title = $form.Text; owner = $PID }
  [Console]::WriteLine((ConvertTo-Json -InputObject $ready -Compress))
})
$timer = New-Object Windows.Forms.Timer
if ($Seconds -gt 0) {
  $timer.Interval = $Seconds * 1000
  $timer.Add_Tick({ $form.Close() })
  $timer.Start()
}
try { [Windows.Forms.Application]::Run($form) } finally { $timer.Dispose(); $form.Dispose() }
