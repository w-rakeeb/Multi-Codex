using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;
using F = System.Windows.Forms;

record Options
{
    public string Theme { get; set; } = "Presence";
    public string BackgroundHex { get; set; } = "";
    public int RefreshSeconds { get; set; } = 15;
    public bool Live { get; set; } = true;
    public bool Tray { get; set; } = true;
    public bool Background { get; set; } = true;
    public bool StartMinimized { get; set; } = true;
    public bool Alerts { get; set; } = true;
    public bool PreferReset { get; set; } = true;
    public bool SmartStart { get; set; }
    public bool Overnight { get; set; } = true;
    public bool Motion { get; set; } = true;
    public bool ShowTray {get;set;} = true;
    public bool Mini {get;set;}
    public bool OnTop {get;set;}
    public bool ShowTaskbar {get;set;} = true;
    public bool Diagnostics {get;set;} = true;
    public Dictionary<string, string> Names { get; set; } = new();
}

partial class Relay : Window
{
    const string Origin = "https://relay.local/";
    static readonly string Home = AppContext.BaseDirectory;
    static readonly string Data = Path.Combine(Home, "Data"), Prefs = Path.Combine(Data, "GUI", "preferences.json");
    static readonly string BundledNode = Path.Combine(Home, "Runtime", "node.exe");
    static readonly string LocalNode = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
    static string Node => File.Exists(BundledNode) ? BundledNode : LocalNode;
    static readonly string VersionName = Assembly.GetExecutingAssembly().GetName().Version!.ToString(3);
    static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };
    static readonly string Startup = "\"" + Environment.ProcessPath + "\" --startup";
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly WebView2 view = new();
    readonly DispatcherTimer clock = new() { Interval = TimeSpan.FromMilliseconds(500) };
    readonly F.NotifyIcon tray = new();
    readonly Options prefs;
    bool exit, busy, ready, night, blocked;
    long due = long.MaxValue;
    long lastTick;
    (long Quota, long Accounts, long Policy, int Last) liveStamp;
    bool readingLive, haveSnapshot;
    int revision;
    // Read only file metadata and the last routed index. A heartbeat alone
    // must not launch another copy of the engine or ask for more usage.
    static (long, long, long, int) LiveStamp(string root)
    {
        long Stamp(string name) => File.GetLastWriteTimeUtc(Path.Combine(root, name)).Ticks;
        int last = -1;
        try
        {
            var path = Path.Combine(root, "router-status.json");
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var doc = JsonDocument.Parse(stream);
            if (doc.RootElement.TryGetProperty("lastAccountIndex", out var id) && id.ValueKind == JsonValueKind.Number) last = id.GetInt32();
            foreach (var key in new[] {"requests", "sockets", "active","rotations"})
                if (doc.RootElement.TryGetProperty(key, out var n) && n.TryGetInt32(out var value)) last = HashCode.Combine(last, value);
            if(doc.RootElement.TryGetProperty("activeRefs", out var refs))last=HashCode.Combine(last,refs.GetRawText());
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or FormatException) { }
        return (Stamp("allowances.json"), Stamp("workspaces.json"), HashCode.Combine(Stamp("routing.json"), Stamp("smart-start.json")), last);
    }
    async Task Live()
    {
        if (!haveSnapshot || readingLive || !prefs.Live) return;
        readingLive = true;
        var ticket = revision;
        var scope = Profiles;
        try
        {
            var stamp = await Task.Run(() => LiveStamp(scope));
            if (stamp == liveStamp && Environment.TickCount64 < nextLiveCheck) return;
            if (ticket != revision || busy || !ready) return;
            var data = await Request("live", "");
            if (ticket != revision || !ready || busy || !prefs.Live || data?["live"]?.GetValue<bool>() != true) return;
            liveStamp = stamp;
            nextLiveCheck = Environment.TickCount64 + 15000;
            Track(data);
            AttachResetClock(data);
            Post(new { type = "live", data });
        }
        catch (Exception) { /* A file can be replaced while it is being read. Retry on the next tick. */ }
        finally { readingLive = false; }
    }
    int warned = -1;
    string lastRoute = "";
    string Profiles => Path.Combine(Data, "Profiles");
    // Keep the existing startup value so upgrades cannot start two managers.
    static void MigrateStartup()
    {
        using var key = Registry.CurrentUser.OpenSubKey(RunKey, true);
        if (key?.GetValue("RelayWorkspaceSwitcher") is not string value) return;
        // Match the exact command this installation wrote. Leave other copies
        // and custom startup commands alone, including their extra arguments.
        foreach (var previous in new[] { "Codex Multi.exe", "Relay.exe" })
        {
            string old = "\"" + Path.Combine(Home, previous) + "\" --startup";
            if (!string.Equals(value, old, StringComparison.OrdinalIgnoreCase)) continue;
            key.SetValue("RelayWorkspaceSwitcher", Startup);
            break;
        }
    }
    static bool StartupEnabled() { using var k = Registry.CurrentUser.OpenSubKey(RunKey); return k?.GetValue("RelayWorkspaceSwitcher") as string == Startup; }
    static void Save(Options p)
    {
        File.WriteAllText(Prefs + ".tmp", JsonSerializer.Serialize(p)); File.Move(Prefs + ".tmp", Prefs, true);
    }
    [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint state);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int key, ref int value, int size);
    static void Open(string url) => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
    static EventWaitHandle? signal;
    [STAThread]
    public static void Main(string[] args)
    {
        if (args.Length == 1 && (args[0].StartsWith("--vault-", StringComparison.Ordinal) || args[0].StartsWith("--router", StringComparison.Ordinal)))
        {
            Environment.ExitCode = BackgroundCommand(args[0]);
            return;
        }
        using var one = new Mutex(true, @"Local\RelayWorkspaceSwitcherV2", out var first);
        signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\RelayWorkspaceSwitcherShowV2");
        var startup = args.Contains("--startup");
        if (!first) { if (!startup) signal.Set(); return; }
        try
        {
            Directory.CreateDirectory(Path.Combine(Data, "GUI"));
            EnsurePrivateProfiles();
            var options = File.Exists(Prefs) ? JsonSerializer.Deserialize<Options>(File.ReadAllText(Prefs), Json) ?? new() : new Options();
            if (!File.Exists(Prefs)) Save(options);
            MigrateStartup();
            var app = new Application();
            var w = new Relay(options, startup);
            ThreadPool.RegisterWaitForSingleObject(signal, (_, _) => w.Dispatcher.BeginInvoke(w.Restore), null, -1, false);
            app.Run(w);
        }
        catch { MessageBox.Show("Extract Multi Codex to a writable folder and make sure Microsoft Edge WebView2 is installed.", "Multi Codex could not open"); }
    }
    Relay(Options options, bool startup)
    {
        prefs = options;
        Title = "Multi Codex";
        ShowInTaskbar = prefs.ShowTaskbar;
        Topmost = prefs.OnTop;
        ConfigureFrame();
        LogEvent("Window started");
        var iconSize = F.SystemInformation.SmallIconSize;
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("window-icon"))
            tray.Icon = stream == null
                ? System.Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath!)
                : new System.Drawing.Icon(stream, iconSize);
        tray.Text = Title;
        tray.Visible = prefs.ShowTray;
        var menu = tray.ContextMenuStrip = new F.ContextMenuStrip();
        menu.Items.Add("Open Multi Codex", null, (_, _) => Restore());
        menu.Items.Add("Toggle mini mode", null, (_, _) => { Restore(); ChangeMode(!prefs.Mini); });
        menu.Items.Add("Refresh workspaces", null, (_, _) => _ = RefreshAll());
        menu.Items.Add("Exit Multi Codex", null, (_, _) => { exit = true; Close(); });
        tray.DoubleClick += (_, _) => Restore();
        StateChanged += (_, _) => { if (IsLoaded && ((prefs.Tray && prefs.ShowTray) || !prefs.ShowTaskbar) && WindowState == WindowState.Minimized) Hide(); };
        Closing += (_, e) =>
        {
            if (!exit && prefs.Background) { e.Cancel = true; Hide(); return; }
            if (blocked) { e.Cancel = true; exit = false; Toast("Finishing an account change. Try again shortly."); }
        };
        Closed += (_, _) => { ready = false; clock.Stop(); shutdown.Cancel(); EndWorker(); var icon = tray.Icon; tray.Dispose(); icon?.Dispose(); SetThreadExecutionState(0x80000000); view.Dispose(); };
        clock.Tick += (_, _) => Tick();
        if (startup && prefs.StartMinimized) { ShowActivated = false; WindowState = WindowState.Minimized; }
        Loaded += async (_, _) =>
        {
            if (startup && prefs.StartMinimized && ((prefs.Tray && prefs.ShowTray) || !prefs.ShowTaskbar)) Hide();
            try { await Initialize(); } catch { MessageBox.Show("Multi Codex requires the Microsoft Edge WebView2 Runtime. Verify the installation and reopen Multi Codex.", "Multi Codex"); exit = true; Close(); }
        };
    }
    async Task Initialize()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Data, "Browser"));
        await view.EnsureCoreWebView2Async(env);
        var web = view.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false; web.Settings.AreDefaultContextMenusEnabled = false;
        web.Settings.AreHostObjectsAllowed = false; web.Settings.IsStatusBarEnabled = false;
        web.Settings.IsZoomControlEnabled = false;
        web.NavigationStarting += (_, e) => e.Cancel = e.Uri != Origin + "index.html";
        web.NewWindowRequested += (_, e) => e.Handled = true;
        web.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        web.DownloadStarting += (_, e) => e.Cancel = true;
        web.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
        web.WebResourceRequested += (_, e) =>
        {
            var u = new Uri(e.Request.Uri);
            var file = u.AbsolutePath.TrimStart('/');
            var stream = e.Request.Uri.StartsWith(Origin, StringComparison.Ordinal) ? Assembly.GetExecutingAssembly().GetManifestResourceStream("web/" + file) : null;
            var type = Path.GetExtension(file) switch { ".css" => "text/css", ".js" => "text/javascript", ".svg" => "image/svg+xml", ".png" => "image/png", ".woff2" => "font/woff2", _ => "text/html; charset=utf-8" };
            e.Response = env.CreateWebResourceResponse(stream ?? new MemoryStream(), stream == null ? 404 : 200, stream == null ? "Not Found" : "OK", "Content-Type: " + type + "\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'self'; connect-src 'none'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'");
        };
        web.WebMessageReceived += async (_, e) =>
        {
            if (e.Source != Origin + "index.html") return;
            try { using var doc = JsonDocument.Parse(e.WebMessageAsJson); await Handle(doc.RootElement); }
            catch { Toast("This change could not be completed. Check the settings and try again."); }
        };
        web.Navigate(Origin + "index.html");
    }
    void Post(object msg) { if (ready) view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(msg)); }
    void Toast(string text) => Post(new { type = "toast", text });
    void OptionsChanged()
    {
        Post(new { type = "prefs", prefs, version = VersionName, login = StartupEnabled(), motion = SystemParameters.ClientAreaAnimation, discord = File.Exists(Hook), routerStartup = RouterStartup(), runtime = Environment.Version.ToString(), webview = view.CoreWebView2?.Environment.BrowserVersionString, build = ThisBuild });
    }
    void Tick()
    {
        var now = Environment.TickCount64;
        if (now - lastTick < 850) return;
        lastTick = now;
        var active = prefs.Overnight && (DateTime.Now.Hour >= 22 || DateTime.Now.Hour < 8);
        if (active != night) { night = active; if (SetThreadExecutionState(active ? 0x80000001u : 0x80000000u) == 0) Toast("Windows could not keep this computer awake."); }
        if (!busy && !probing && prefs.RefreshSeconds > 0 && now >= due) _ = RefreshAll();
        else if (!busy) _ = Live();
        if (prefs.SmartStart && haveSnapshot && !busy && !probing && signingIn == null) _ = CheckSmartStart(now);
        Post(new { type = "tick", night });
    }
    async Task Handle(JsonElement m)
    {
        string op = m.GetProperty("op").GetString() ?? "";
        string val = m.TryGetProperty("val", out var param) ? param.ToString() : "";
        switch (op)
        {
            case "ready":
                ready = true; OptionsChanged(); clock.Start();
                await Run("status");
                if (prefs.RefreshSeconds > 0) due = Environment.TickCount64;
                return;
            case "resetSize": PlaceFrame(true); return;
            case "miniMode": ChangeMode(!prefs.Mini); return;
            case "topmost": Topmost = prefs.OnTop = !prefs.OnTop; Save(prefs); OptionsChanged(); return;
            case "creator": Open("https://github.com/w-rakeeb"); return;
            case "issues": Open(Repo + "/issues"); return;
            case "docs": Open(Repo + "#getting-started"); return;
            case "safety": Open(Repo + "/blob/main/SECURITY.md"); return;
            case "notices": Open(Path.Combine(Home,"Notices")); return;
            case "logs": Directory.CreateDirectory(LogDir); Open(LogDir); return;
            case "recovery":
                var recovery = Path.Combine(Profiles,"Recovery");
                if (Directory.Exists(recovery)) Open(recovery); else Toast("No connection backups yet.");
                return;
            case "copyHealth":
                if (healthSummary == "") { Toast("Run a connection check first."); return; }
                System.Windows.Clipboard.SetText(healthSummary); Toast("Diagnostics copied without account details."); return;
            case "exitApp": exit = true; Close(); return;
            case "repo": Open(Repo); return;
            case "release": Open(Repo + "/releases/latest"); return;
            case "updates": await Updates(); return;
            case "node": Open("https://nodejs.org/en/download"); return;
            case "reports":
                {
                    var folder = Path.Combine(Data, "Reports"); if (Directory.Exists(folder)) Open(folder); else Toast("Your first report will be saved after a usage refresh."); return;
                }
            case "cancelLogin": signingIn?.Cancel(); return;
            case "discord": SetHook(val); OptionsChanged(); return;
            case "settings":
                {
                    var next = param.Deserialize<Options>(Json)!;
                    if (!new[] { 15, 30, 60, 120, 300, 600, 0 }.Contains(next.RefreshSeconds) || !CanvasColors.ContainsKey(next.Theme)) return;
                    bool reset = prefs.RefreshSeconds != next.RefreshSeconds;
                    if (!ValidCanvas(next.BackgroundHex)) return;
                    if (prefs.SmartStart != next.SmartStart) smartStartDue = 0;
                    prefs.SmartStart = next.SmartStart;
                    prefs.BackgroundHex = next.BackgroundHex;
                    prefs.Diagnostics = next.Diagnostics;
                    prefs.ShowTray = tray.Visible = next.ShowTray;
                    prefs.ShowTaskbar = ShowInTaskbar = next.ShowTaskbar;
                    Topmost = prefs.OnTop = next.OnTop;
                    prefs.Live = next.Live; prefs.Theme = next.Theme; SetFrameTheme(); prefs.Motion = next.Motion; prefs.Overnight = next.Overnight; prefs.Alerts = next.Alerts; prefs.Tray = next.Tray; prefs.Background = next.Background; prefs.StartMinimized = next.StartMinimized; prefs.PreferReset = next.PreferReset; prefs.RefreshSeconds = next.RefreshSeconds;
                    Save(prefs); if (reset) due = Environment.TickCount64 + prefs.RefreshSeconds * 1000L; OptionsChanged(); return;
                }
            case "startup":
                {
                    using var key = Registry.CurrentUser.CreateSubKey(RunKey);
                    if (param.GetBoolean()) key.SetValue("RelayWorkspaceSwitcher", Startup); else if (StartupEnabled()) key.DeleteValue("RelayWorkspaceSwitcher", false);
                    OptionsChanged(); return;
                }
            case "rename":
                {
                    var name = param.GetProperty("name").GetString()!.Trim();
                    if (name.Length is < 1 or > 32 || name.Any(char.IsControl)) { Toast("Choose a name between 1 and 32 characters."); return; }
                    var refKey = param.TryGetProperty("ref", out var rk) ? rk.GetString() : null;
                    if (refKey == null || !System.Text.RegularExpressions.Regex.IsMatch(refKey, @"\A[0-9a-f]{24}\z")) return;
                    prefs.Names[refKey] = name; Save(prefs); OptionsChanged(); Toast("Display name saved in Multi Codex."); return;
                }
        }
        if (signingIn != null && op is not ("refresh" or "status"))
        { Toast("Finish or cancel sign-in first."); return; }
        if (busy && !blocked && op != "refresh")
        {
            while (busy && !blocked && ready) await Task.Delay(25);
        }
        if (busy || !ready) { Post(new { type = "failure", text = "Another change is finishing. Please try again." }); return; }
        switch (op)
        {
            case "signin":
                await Login(val); return;
            case "checkConnection":
                await Run("status");
                Post(new { type = "connectionResult", state = lastRoute, startup = RouterStartup() });
                return;
            case "status": await Run(op); return;
            case "refresh": await RefreshAll(); return;
            case "order":
            case "seatThreshold":
            case "threshold":
            case "use":
            case "useAuto":
            case "resume":
            case "switch":
            case "automatic":
            case "repair":
            case "reconnect":
            case "direct":
            case "forgetProfile":
                if (op == "threshold" && !int.TryParse(val, out _)) { Toast("Invalid threshold."); return; }
                if ((op == "switch" || op == "use" || op == "useAuto") && !System.Text.RegularExpressions.Regex.IsMatch(val, @"\A[0-9]{1,6}(:[0-9a-f]{24})?\z")) { Toast("Invalid workspace reference. Refresh and retry."); return; }
                await Run(op, val); return;
            default: return;
        }
    }
}
