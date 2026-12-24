// A small application for the computer use test. It appears outside the screen, so it never gets in the way.
using System; using System.Drawing; using System.Windows.Forms;
static class Target {
  [STAThread] static void Main(string[] args) {
    var form = new Form { Text = "Target " + (args.Length > 0 ? args[0] : ""), StartPosition = FormStartPosition.Manual, Location = new Point(args.Length > 1 ? int.Parse(args[1]) : -3000, 100), Size = new Size(420, 320), ShowInTaskbar = false, BackColor = Color.SteelBlue };
    var name = new TextBox { AccessibleName = "Name", Left = 20, Top = 20, Width = 200 }; var secret = new TextBox { AccessibleName = "Secret", Left = 20, Top = 50, Width = 200, UseSystemPasswordChar = true, Text = "hidden-value" };
    var agree = new CheckBox { Text = "Agree", Left = 20, Top = 80 }; var result = new Label { Left = 20, Top = 150, Width = 350, Text = "Waiting" }; var go = new Button { Text = "Greet", Left = 20, Top = 110 }; var off = new Button { Text = "Unavailable", Left = 120, Top = 110, Enabled = false };
    go.Click += (s, e) => { result.Text = "Hello " + name.Text + (agree.Checked ? ", agreed" : ""); };
    form.Controls.AddRange(new Control[] { name, secret, agree, go, off, result });
    form.KeyPreview = true; form.KeyDown += (s, e) => { if (e.Control && e.KeyCode == Keys.G) result.Text = "Shortcut"; };
    form.MouseWheel += (s, e) => { result.Text = "Wheel " + e.Delta; };
    Application.Run(form);
  }
}
