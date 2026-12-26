using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Automation;
using System.Windows.Automation.Provider;
using System.Windows.Forms;

namespace MockGrok
{
    // C# 5 only (compiled with the .NET Framework 4.x csc.exe on CI): no $"..." strings, no ?., no nameof,
    // no expression-bodied members, no out var.
    //
    // Log tokens written to <logPath> (one per line, "<UTC o-format stamp> <TOKEN>"):
    //   READY, TITLE <chat title>, SIDEBAR <bot>, HANGUP, HANGUP_STUCK, HANGUP_REMOVED, HANGUP_VISIBLE,
    //   START, MODAL, END_AND_CHAT (every click on End and chat), ENDCHAT, ENDCHAT_IGNORED, ENDCHAT_STUCK,
    //   CANCEL, MUTE, UNMUTE, RETURN, REPLY_ARMED, REPLY, REPLY_BLOCKED, MINIMIZE, RESTORE, FORCE.
    //
    // Sidebar bots (real roster bots): Popp Bot, Homer, Marge, Comic Book Guy. Clicking one logs
    // "SIDEBAR <bot>" and then retitles the chat ("TITLE <bot - role>"). The selected bot is tracked in ActiveBot.
    //
    // Chained transfers: Hang up -> sidebar -> Start voice chat -> Hang up can repeat any number of times.
    //
    // Test flags (all optional, after the two positional args <logPath> <controlDir>):
    //   --start-delay <ms>            delay before Hang up appears after Start voice chat is clicked
    //   --hangup-lag <ms>             delay before Hang up is removed after it is clicked
    //   --modal-first-click-ignored   first click on "End and chat" is ignored, second dismisses
    //   --modal-never-closes          "End and chat" never dismisses the modal
    //   --hangup-stuck                Hang up stays mounted after being clicked
    //   --start-ignored-once          first Start voice chat click is ignored, logs START_IGNORED (control file start-ignored-once does the same)
    //   --hide-mute-on-idle           Mute button removed while idle, logs MUTE_REMOVED (control file hide-mute-on-idle does the same)
    public class StandInOptions
    {
        public int StartDelayMs;
        public int HangupLagMs;
        public bool ModalFirstClickIgnored;
        public bool ModalNeverCloses;
        public bool HangupStuck;
        public bool StartIgnoredOnce;
        public bool HideMuteOnIdle;

        public static StandInOptions Parse(string[] args, int firstIndex)
        {
            StandInOptions o = new StandInOptions();
            for (int i = firstIndex; i < args.Length; i++)
            {
                string a = args[i];
                string inlineValue = null;
                int eq = a.IndexOf('=');
                if (a.StartsWith("--") && eq > 0)
                {
                    inlineValue = a.Substring(eq + 1);
                    a = a.Substring(0, eq);
                }
                switch (a)
                {
                    case "--start-delay":
                        o.StartDelayMs = ReadMs(args, ref i, inlineValue);
                        break;
                    case "--hangup-lag":
                        o.HangupLagMs = ReadMs(args, ref i, inlineValue);
                        break;
                    case "--modal-first-click-ignored":
                        o.ModalFirstClickIgnored = true;
                        break;
                    case "--modal-never-closes":
                        o.ModalNeverCloses = true;
                        break;
                    case "--start-ignored-once":
                        o.StartIgnoredOnce = true;
                        break;
                    case "--hide-mute-on-idle":
                        o.HideMuteOnIdle = true;
                        break;
                    case "--hangup-stuck":
                        o.HangupStuck = true;
                        break;
                    default:
                        break; // unknown flags are ignored
                }
            }
            return o;
        }

        static int ReadMs(string[] args, ref int i, string inlineValue)
        {
            string raw = inlineValue;
            if (raw == null)
            {
                if (i + 1 >= args.Length) return 0;
                i++;
                raw = args[i];
            }
            int v;
            if (!int.TryParse(raw, out v)) return 0;
            return v < 0 ? 0 : v;
        }
    }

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
        readonly StandInOptions opts;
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
        bool hungUp; // sticky on purpose: a reply armed before a Hang up stays blocked even after a new call starts
        bool replyDone;
        DateTime replyAt;
        int tick;
        bool minimized;
        bool startPending;
        bool hangupPending;
        int endChatClicks;
        bool modalOnOpen;
        string activeBot = "";

        // Short name of the bot last picked in the sidebar ("" until the first sidebar click).
        public string ActiveBot { get { return activeBot; } }

        public StandIn(string logPath, string controlDir) : this(logPath, controlDir, new StandInOptions())
        {
        }

        public StandIn(string logPath, string controlDir, StandInOptions options)
        {
            this.logPath = logPath;
            this.controlDir = controlDir;
            this.opts = options ?? new StandInOptions();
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

            // Sidebar: real roster bots (ids homer, marge, comic-book-guy, popp-bot in bots/wake-map.json).
            homer = MakeBotButton("Homer - Designer", "Homer", 24, 120);
            marge = MakeBotButton("Marge - Homemaker", "Marge", 260, 120);
            comic = MakeBotButton("Comic Book Guy - Collector", "Comic Book Guy", 24, 300);
            popp = MakeBotButton("PoppBot, Main Bot", "Popp Bot", 260, 300);

            start = new Button();
            start.Text = "Start voice chat";
            start.AccessibleName = "Start voice chat";
            start.Bounds = new System.Drawing.Rectangle(24, 180, 220, 48);
            start.Click += delegate { if (ConsumeStartIgnore()) { Log("START_IGNORED"); return; } OnStart(); };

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

        Button MakeBotButton(string label, string shortName, int x, int y)
        {
            Button b = new Button();
            b.Text = label;
            b.AccessibleName = label;
            b.Bounds = new System.Drawing.Rectangle(x, y, 220, 48);
            b.Click += delegate { OpenChat(label, shortName); };
            return b;
        }

        void RunAfter(int ms, Action action)
        {
            if (ms <= 0)
            {
                action();
                return;
            }
            Timer t = new Timer();
            t.Interval = ms;
            t.Tick += delegate
            {
                t.Stop();
                t.Dispose();
                action();
            };
            t.Start();
        }

        void NameChat(string bot)
        {
            Text = bot;
            Name = bot;
            AccessibleName = bot;
            Log("TITLE " + bot);
        }

        // Sidebar click. Logs "SIDEBAR <bot>", records the active bot, then retitles the chat.
        // With control file "end-chat-on-open" armed, the next opened chat shows the
        // Cancel / End and chat modal once, so the modal appears inside a transfer as in Grok Bot.
        void OpenChat(string title, string shortName)
        {
            activeBot = shortName;
            Log("SIDEBAR " + shortName);
            NameChat(title);
            // The 200 ms tick may not have read "end-chat-on-open" yet: consume it here too so the arming cannot race the click.
            string armFile = Path.Combine(controlDir, "end-chat-on-open");
            if (!modalOnOpen && File.Exists(armFile))
            {
                try { File.Delete(armFile); } catch { }
                modalOnOpen = true;
            }
            if (!modalOnOpen) return;
            modalOnOpen = false;
            ShowEndChat();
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
            if (opts.HangupStuck)
            {
                // Button stays mounted and the call keeps going.
                Log("HANGUP");
                Log("HANGUP_STUCK");
                return;
            }
            if (hangupPending) return;
            hungUp = true;
            if (opts.HangupLagMs <= 0)
            {
                ShowCall(false);
                Log("HANGUP");
                return;
            }
            hangupPending = true;
            Log("HANGUP");
            RunAfter(opts.HangupLagMs, delegate
            {
                hangupPending = false;
                ShowCall(false);
                Log("HANGUP_REMOVED");
            });
        }

        void OnStart()
        {
            if (startPending) return;
            if (opts.StartDelayMs <= 0)
            {
                ShowCall(true);
                Log("START");
                return;
            }
            startPending = true;
            if (Controls.Contains(start)) Controls.Remove(start);
            Log("START");
            RunAfter(opts.StartDelayMs, delegate
            {
                startPending = false;
                ShowCall(true);
                Log("HANGUP_VISIBLE");
            });
        }

        void ShowEndChat()
        {
            popup.Hide();
            progress.Visible = false;
            back.Visible = false;
            endChatClicks = 0;
            if (Controls.Contains(start)) Controls.Remove(start);
            if (!Controls.Contains(cancel)) Controls.Add(cancel);
            if (!Controls.Contains(endChat)) Controls.Add(endChat);
            Log("MODAL");
        }

        void OnEndChat()
        {
            Log("END_AND_CHAT");
            endChatClicks += 1;
            if (opts.ModalNeverCloses)
            {
                Log("ENDCHAT_STUCK");
                return;
            }
            if (opts.ModalFirstClickIgnored && endChatClicks == 1)
            {
                Log("ENDCHAT_IGNORED");
                return;
            }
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

        bool startIgnoreDone;
        bool hideMuteOnIdle;
        Button removedMute;

        bool ConsumeStartIgnore()
        {
            if (opts.StartIgnoredOnce && !startIgnoreDone)
            {
                startIgnoreDone = true;
                return true;
            }
            string flag = Path.Combine(controlDir, "start-ignored-once");
            if (!File.Exists(flag)) return false;
            try { File.Delete(flag); } catch { }
            return true;
        }

        void HideMuteIfIdle()
        {
            string hideFlag = Path.Combine(controlDir, "hide-mute-on-idle");
            if (opts.HideMuteOnIdle) hideMuteOnIdle = true;
            if (File.Exists(hideFlag))
            {
                try { File.Delete(hideFlag); } catch { }
                hideMuteOnIdle = true;
            }
            if (!hideMuteOnIdle) return;
            // Idle = the Start voice chat button is showing. The real Grok Bot app has no Mute button then.
            if (Controls.Contains(start))
            {
                Button muteBtn = null;
                foreach (Control c in popup.Controls)
                {
                    Button b = c as Button;
                    if (b != null && (b.AccessibleName == "Mute" || b.AccessibleName == "Unmute")) muteBtn = b;
                }
                if (muteBtn != null)
                {
                    removedMute = muteBtn;
                    popup.Controls.Remove(muteBtn);
                    Log("MUTE_REMOVED");
                }
            }
            else if (removedMute != null)
            {
                if (!popup.Controls.Contains(removedMute)) popup.Controls.Add(removedMute);
                removedMute = null;
            }
        }

        void OnTick()
        {
            tick += 1;
            HideMuteIfIdle();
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
            string modalOnOpenFile = Path.Combine(controlDir, "end-chat-on-open");
            if (File.Exists(modalOnOpenFile))
            {
                try { File.Delete(modalOnOpenFile); } catch { }
                modalOnOpen = true;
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
                ForceForeground();
                Log("RESTORE");
                return;
            }
            if (!minimized && tick % 5 == 0)
            {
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
            StandInOptions options = StandInOptions.Parse(args, 2);
            Application.EnableVisualStyles();
            Application.Run(new StandIn(args[0], args[1], options));
        }
    }

    public class MuteButton : Button
    {
        const int WM_GETOBJECT = 0x003D;
        const int UiaRootObjectId = -25;
        readonly object gate = new object();
        MuteProvider provider;
        volatile bool muted;
        public event Action<bool> Toggled;

        public MuteButton()
        {
        }

        public bool Muted { get { return muted; } }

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

        // Mouse / keyboard click path (UI thread).
        protected override void OnClick(EventArgs e)
        {
            base.OnClick(e);
            bool next = FlipState();
            ApplyState(next);
        }

        // Flips the logical state immediately so a UIA client reading
        // ToggleState right after Toggle() sees the new value.
        internal bool FlipState()
        {
            lock (gate)
            {
                muted = !muted;
                return muted;
            }
        }

        // UI-thread side effects: label, accessible name, UIA events, log callback.
        internal void ApplyState(bool state)
        {
            string label = state ? "Unmute" : "Mute";
            Text = label;
            AccessibleName = label;
            MuteProvider p = provider;
            if (p != null) p.RaiseChanged(state);
            Action<bool> handler = Toggled;
            if (handler != null) handler(state);
        }

        internal void ToggleFromUia()
        {
            bool next = FlipState();
            try
            {
                if (IsHandleCreated) BeginInvoke((Action)delegate { ApplyState(next); });
                else ApplyState(next);
            }
            catch
            {
                try { ApplyState(next); } catch { }
            }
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
            if (propertyId == AutomationElementIdentifiers.NameProperty.Id) return owner.Muted ? "Unmute" : "Mute";
            if (propertyId == AutomationElementIdentifiers.IsControlElementProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsContentElementProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsEnabledProperty.Id) return true;
            if (propertyId == AutomationElementIdentifiers.IsKeyboardFocusableProperty.Id) return true;
            if (propertyId == TogglePatternIdentifiers.ToggleStateProperty.Id) return ToggleState;
            return null;
        }
        // Muted => "Unmute" label and ToggleState.On; not muted => "Mute" label and ToggleState.Off.
        public ToggleState ToggleState { get { return owner.Muted ? ToggleState.On : ToggleState.Off; } }
        public void Toggle()
        {
            owner.ToggleFromUia();
        }

        internal void RaiseChanged(bool state)
        {
            try
            {
                ToggleState newState = state ? ToggleState.On : ToggleState.Off;
                ToggleState oldState = state ? ToggleState.Off : ToggleState.On;
                AutomationInteropProvider.RaiseAutomationPropertyChangedEvent(
                    this,
                    new AutomationPropertyChangedEventArgs(TogglePatternIdentifiers.ToggleStateProperty, oldState, newState));
                AutomationInteropProvider.RaiseAutomationPropertyChangedEvent(
                    this,
                    new AutomationPropertyChangedEventArgs(AutomationElementIdentifiers.NameProperty, state ? "Mute" : "Unmute", state ? "Unmute" : "Mute"));
            }
            catch { }
        }
    }
}
