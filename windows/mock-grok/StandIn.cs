using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MockGrok
{
    public class StandIn : Form
    {
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
        [DllImport("user32.dll")] static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        readonly string logPath;
        readonly string controlDir;
        readonly Button hangup;
        readonly Button homer;
        readonly Button start;
        readonly Label speaking;
        bool hungUp;
        bool replyDone;
        DateTime replyAt;
        int tick;
        bool minimized;

        public StandIn(string logPath, string controlDir)
        {
            this.logPath = logPath;
            this.controlDir = controlDir;
            Text = "Grok Bot";
            Name = "Grok Bot";
            AccessibleName = "Grok Bot";
            StartPosition = FormStartPosition.Manual;
            Bounds = new System.Drawing.Rectangle(60, 40, 640, 480);
            TopMost = false;

            hangup = new Button();
            hangup.Text = "End call";
            hangup.AccessibleName = "End call";
            hangup.Bounds = new System.Drawing.Rectangle(24, 24, 220, 48);
            hangup.Click += delegate { OnHangup(); };

            homer = new Button();
            homer.Text = "Homer";
            homer.AccessibleName = "Homer";
            homer.Bounds = new System.Drawing.Rectangle(24, 88, 220, 48);

            start = new Button();
            start.Text = "Start voice chat";
            start.AccessibleName = "Start voice chat";
            start.Bounds = new System.Drawing.Rectangle(24, 152, 220, 48);
            start.Click += delegate { OnStart(); };

            speaking = new Label();
            speaking.Text = "";
            speaking.Bounds = new System.Drawing.Rectangle(24, 220, 400, 40);

            Controls.Add(hangup);
            Controls.Add(homer);
            Controls.Add(speaking);

            var timer = new Timer();
            timer.Interval = 200;
            timer.Tick += delegate { OnTick(); };
            timer.Start();
            Shown += delegate { Log("READY"); };
        }

        void OnHangup()
        {
            if (!Controls.Contains(hangup)) return;
            hungUp = true;
            Controls.Remove(hangup);
            if (!Controls.Contains(start)) Controls.Add(start);
            Log("HANGUP");
        }

        void OnStart()
        {
            if (Controls.Contains(start)) Controls.Remove(start);
            if (!Controls.Contains(hangup)) Controls.Add(hangup);
            Log("START");
        }

        void OnTick()
        {
            tick += 1;
            string arm = Path.Combine(controlDir, "arm-reply");
            if (!replyDone && replyAt == DateTime.MinValue && File.Exists(arm))
            {
                try { File.Delete(arm); } catch { }
                replyAt = DateTime.UtcNow.AddMilliseconds(2500);
                Log("REPLY_ARMED");
            }
            if (!replyDone && replyAt != DateTime.MinValue && DateTime.UtcNow >= replyAt)
            {
                replyDone = true;
                if (hungUp)
                {
                    Log("REPLY_BLOCKED");
                }
                else
                {
                    speaking.Text = "Speaking";
                    Log("REPLY");
                }
            }
            if (!File.Exists(Path.Combine(controlDir, "force"))) return;
            if (tick % 15 == 0)
            {
                WindowState = FormWindowState.Minimized;
                minimized = true;
                Log("MINIMIZE");
                return;
            }
            if (minimized && tick % 15 == 2)
            {
                WindowState = FormWindowState.Normal;
                minimized = false;
                TopMost = true;
                ForceForeground();
                Log("RESTORE");
                return;
            }
            if (!minimized && tick % 5 == 0)
            {
                TopMost = true;
                ForceForeground();
                Log("FORCE");
            }
        }

        void ForceForeground()
        {
            IntPtr fg = GetForegroundWindow();
            uint fgThread = GetWindowThreadProcessId(fg, IntPtr.Zero);
            uint mine = GetCurrentThreadId();
            if (fgThread != 0 && fgThread != mine) AttachThreadInput(mine, fgThread, true);
            keybd_event(0x12, 0, 0, UIntPtr.Zero);
            keybd_event(0x12, 0, 2, UIntPtr.Zero);
            ShowWindow(Handle, 9);
            SetForegroundWindow(Handle);
            if (fgThread != 0 && fgThread != mine) AttachThreadInput(mine, fgThread, false);
        }

        void Log(string kind)
        {
            File.AppendAllText(logPath, DateTime.UtcNow.ToString("o") + " " + kind + "\r\n");
        }

        [STAThread]
        public static void Main(string[] args)
        {
            if (args.Length < 2) return;
            Application.EnableVisualStyles();
            Application.Run(new StandIn(args[0], args[1]));
        }
    }
}
