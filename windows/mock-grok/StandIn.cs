using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Automation.Provider;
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
        readonly Button marge;
        readonly Button comic;
        readonly Button popp;
        readonly Button start;
        readonly Button cancel;
        readonly Button endChat;
        readonly Button back;
        readonly Label progress;
        readonly Label speaking;
        readonly Form popup;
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

            progress = new Label();
            progress.Text = "Voice chat in progress";
            progress.Bounds = new System.Drawing.Rectangle(24, 24, 280, 32);

            back = new Button();
            back.Text = "Return to the voice chat";
            back.AccessibleName = "Return to the voice chat";
            back.Bounds = new System.Drawing.Rectangle(24, 64, 260, 40);
            back.Click += delegate { ShowPopup(); };

            homer = new Button();
            homer.Text = "Homer - Designer";
            homer.AccessibleName = "Homer - Designer";
            homer.Bounds = new System.Drawing.Rectangle(24, 120, 220, 48);
            marge = new Button();
            marge.Text = "Marge - Homemaker";
            marge.AccessibleName = "Marge - Homemaker";
            marge.Bounds = new System.Drawing.Rectangle(260, 120, 220, 48);
            comic = new Button();
            comic.Text = "Comic Book Guy - Collector";
            comic.AccessibleName = "Comic Book Guy - Collector";
            comic.Bounds = new System.Drawing.Rectangle(24, 300, 220, 48);
            homer.Click += delegate { NameChat("Homer - Designer"); };
            marge.Click += delegate { NameChat("Marge - Homemaker"); };
            comic.Click += delegate { NameChat("Comic Book Guy - Collector"); };
            popp = new Button();
            popp.Text = "Popp Bot";
            popp.AccessibleName = "Popp Bot";
            popp.Bounds = new System.Drawing.Rectangle(260, 300, 220, 48);
            popp.Click += delegate { NameChat("Popp Bot"); };

            start = new Button();
            start.Text = "Start voice chat";
            start.AccessibleName = "Start voice chat";
            start.Bounds = new System.Drawing.Rectangle(24, 180, 220, 48);
            start.Click += delegate { OnStart(); };

            cancel = new Button();
            cancel.Text = "Cancel";
            cancel.AccessibleName = "Cancel";
            cancel.Bounds = new System.Drawing.Rectangle(260, 180, 120, 48);
            cancel.Click += delegate { Log("CANCEL"); };

            endChat = new Button();
            endChat.Text = "End and chat";
            endChat.AccessibleName = "End and chat";
            endChat.Bounds = new System.Drawing.Rectangle(390, 180, 160, 48);
            endChat.Click += delegate { OnEndChat(); };

            speaking = new Label();
            speaking.Text = "";
            speaking.Bounds = new System.Drawing.Rectangle(24, 240, 400, 40);

            var transcript = new GroupBox();
            transcript.Text = "Conversation transcript";
            transcript.AccessibleName = "Conversation transcript";
            transcript.Bounds = new System.Drawing.Rectangle(24, 360, 420, 72);
            var noise = new Label();
            noise.Text = "Return to the voice chat with PoppBot. Start voice chat";
            noise.AccessibleName = "Return to the voice chat with PoppBot. Start voice chat";
            noise.Bounds = new System.Drawing.Rectangle(8, 22, 400, 40);
            transcript.Controls.Add(noise);

            Controls.Add(progress);
            Controls.Add(back);
            Controls.Add(homer);
            Controls.Add(marge);
            Controls.Add(comic);
            Controls.Add(popp);
            Controls.Add(speaking);
            Controls.Add(transcript);

            popup = new Form();
            popup.Text = "Voice chat";
            popup.Name = "Voice chat";
            popup.AccessibleName = "Voice chat";
            popup.StartPosition = FormStartPosition.Manual;
            popup.Bounds = new System.Drawing.Rectangle(720, 40, 360, 220);
            popup.TopMost = false;
            var mute = new MuteButton();
            mute.Text = "Mute";
            mute.AccessibleName = "Mute";
            mute.Bounds = new System.Drawing.Rectangle(24, 24, 180, 40);
            mute.Toggled += delegate(bool muted) { Log(muted ? "MUTE" : "UNMUTE"); };
            hangup = new Button();
            hangup.Text = "Hang up";
            hangup.AccessibleName = "Hang up";
            hangup.Bounds = new System.Drawing.Rectangle(24, 80, 180, 40);
            hangup.Click += delegate { OnHangup(); };
            popup.Controls.Add(mute);
            popup.Controls.Add(hangup);

            var timer = new Timer();
            timer.Interval = 200;
            timer.Tick += delegate { OnTick(); };
            timer.Start();
            Shown += delegate
            {
                ShowCall(true);
                Log("READY");
            };
        }

        void NameChat(string bot)
        {
            Text = bot;
            Name = bot;
            AccessibleName = bot;
            Log("TITLE " + bot);
        }

        void ShowPopup()
        {
            if (!popup.Visible) popup.Show();
            Log("RETURN");
        }

        void ShowCall(bool on)
        {
            progress.Visible = on;
            back.Visible = on;
            if (on)
            {
                if (Controls.Contains(start)) Controls.Remove(start);
                if (!popup.Visible) popup.Show();
            }
            else
            {
                popup.Hide();
                if (!Controls.Contains(start)) Controls.Add(start);
            }
        }

        void OnHangup()
        {
            if (!popup.Visible) return;
            hungUp = true;
            ShowCall(false);
            Log("HANGUP");
        }

        void OnStart()
        {
            ShowCall(true);
            Log("START");
        }

        void ShowEndChat()
        {
            popup.Hide();
            progress.Visible = false;
            back.Visible = false;
            if (Controls.Contains(start)) Controls.Remove(start);
            if (!Controls.Contains(cancel)) Controls.Add(cancel);
            if (!Controls.Contains(endChat)) Controls.Add(endChat);
            Log("MODAL");
        }

        void OnEndChat()
        {
            if (Controls.Contains(cancel)) Controls.Remove(cancel);
            if (Controls.Contains(endChat)) Controls.Remove(endChat);
            if (!Controls.Contains(start)) Controls.Add(start);
            Log("ENDCHAT");
        }

        void Blank()
        {
            popup.Hide();
            progress.Visible = false;
            back.Visible = false;
            if (Controls.Contains(start)) Controls.Remove(start);
        }

        void OnTick()
        {
            tick += 1;
            string titled = Path.Combine(controlDir, "chat-title");
            if (File.Exists(titled))
            {
                string wanted = "";
                try { wanted = File.ReadAllText(titled).Trim(); File.Delete(titled); } catch { }
                if (wanted.Length > 0) NameChat(wanted);
            }
            string modal = Path.Combine(controlDir, "end-chat");
            if (File.Exists(modal))
            {
                try { File.Delete(modal); } catch { }
                ShowEndChat();
            }
            string blank = Path.Combine(controlDir, "blank-ui");
            if (File.Exists(blank))
            {
                try { File.Delete(blank); } catch { }
                Blank();
            }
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

    public class MuteButton : Button
    {
        const int WM_GETOBJECT = 0x003D;
        const int UiaRootObjectId = -25;
        MuteProvider provider;
        public bool Muted;
        public event Action<bool> Toggled;

        public MuteButton()
        {
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_GETOBJECT && m.LParam.ToInt32() == UiaRootObjectId)
            {
                if (provider == null) provider = new MuteProvider(this);
                m.Result = AutomationInteropProvider.ReturnRawElementProvider(Handle, m.WParam, m.LParam, provider);
                return;
            }
            base.WndProc(ref m);
        }

        internal void RaiseToggled(bool state)
        {
            Action<bool> handler = Toggled;
            if (handler != null) handler(state);
        }
    }

    public class MuteProvider : IRawElementProviderSimple, IToggleProvider
    {
        readonly MuteButton owner;
        public MuteProvider(MuteButton owner) { this.owner = owner; }
        public ProviderOptions ProviderOptions { get { return ProviderOptions.ServerSideProvider; } }
        public IRawElementProviderSimple HostRawElementProvider { get { return AutomationInteropProvider.HostProviderFromHandle(owner.Handle); } }
        public object GetPatternProvider(int patternId)
        {
            if (patternId == TogglePatternIdentifiers.Pattern.Id) return this;
            return null;
        }
        public object GetPropertyValue(int propertyId)
        {
            if (propertyId == AutomationElementIdentifiers.ControlTypeProperty.Id) return ControlType.Button.Id;
            if (propertyId == AutomationElementIdentifiers.NameProperty.Id) return "Mute";
            if (propertyId == AutomationElementIdentifiers.IsControlElementProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsContentElementProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsEnabledProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsKeyboardFocusableProperty.Id) return true;
            if (propertyId == TogglePatternIdentifiers.ToggleStateProperty.Id) return ToggleState;
            return null;
        }
        public ToggleState ToggleState { get { return owner.Muted ? ToggleState.On : ToggleState.Off; } }
        public void Toggle()
        {
            bool next = !owner.Muted;
            owner.Muted = next;
            try { owner.BeginInvoke((Action)delegate { owner.RaiseToggled(next); }); }
            catch { owner.RaiseToggled(next); }
        }
    }
}
