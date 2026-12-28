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
    public string Theme { get; set; } = "Graphite";
    public int RefreshSeconds { get; set; } = 15;
    public bool Live { get; set; } = true;
    public bool Tray { get; set; } = true;
    public bool Background { get; set; } = true;
    public bool StartMinimized { get; set; } = true;
    public bool Alerts { get; set; } = true;
    public bool PreferReset { get; set; } = true;
    public bool Overnight { get; set; } = true;
    public bool Motion { get; set; } = true;
    public string Manager { get; set; } = "";
    public bool Control { get; set; }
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
    (long Quota,long Accounts,long Policy,int Last) liveStamp;
    bool readingLive, haveSnapshot;
    int revision;
    // Read only file metadata and the last routed index. A heartbeat alone
    // must not launch another copy of the engine or ask for more usage.
    (long,long,long,int) LiveStamp()
    {
        long Stamp(string name) => File.GetLastWriteTimeUtc(Path.Combine(Profiles,name)).Ticks;
        int last = -1;
        try
        {
            var path = Path.Combine(Profiles,"app-bind","runtime-rotation-app-bind-status.json");
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var doc = JsonDocument.Parse(stream);
            if (doc.RootElement.TryGetProperty("lastAccountIndex", out var id) && id.ValueKind == JsonValueKind.Number) last = id.GetInt32();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException or FormatException) { }
        return (Stamp("quota-cache.json"),Stamp("openai-codex-accounts.json"),Stamp("account-policies.json"),last);
    }
    async Task Live()
    {
        if (!haveSnapshot || readingLive || !prefs.Live || (prefs.Manager!="" && !prefs.Control) || !File.Exists(Node)) return;
        readingLive = true;
        var ticket = revision;
        try
        {
            var stamp = LiveStamp();
            if (stamp == liveStamp || ClassicRunning()) return;
            var start = Setup(false, false);
            start.ArgumentList.Add("live");
            using var process = Process.Start(start)!;
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            using var deadline = new CancellationTokenSource(5000);
            try { await process.WaitForExitAsync(deadline.Token); }
            catch (OperationCanceledException) { if (!process.HasExited) process.Kill(); return; }
            await errors;
            var data = JsonNode.Parse(await output);
            if (ticket != revision || !ready || busy || !prefs.Live || data?["live"]?.GetValue<bool>() != true) return;
            liveStamp = stamp;
            Post(new {type="live",data});
        }
        catch (Exception ex) when (ex is IOException or JsonException or UnauthorizedAccessException or InvalidOperationException or System.ComponentModel.Win32Exception)
        { /* Retry on the next tick if a file was being replaced. */ }
        finally { readingLive = false; }
    }
    int warned = -1;
    string lastRoute = "";
    bool Watching => prefs.Manager != "" && (!prefs.Control || ClassicRunning());
    string Profiles => Path.Combine(prefs.Manager == "" ? Data : prefs.Manager, "Profiles");
    static bool ClassicRunning()
    {
        foreach (var p in Process.GetProcessesByName("Workspace Switcher")) { using (p) { if (!p.HasExited) return true; } }
        return false;
    }
    // Keep the existing startup value so upgrades cannot start two managers.
    static void MigrateStartup()
    {
        using var key=Registry.CurrentUser.OpenSubKey(RunKey,true);
        string legacy = "\"" + Path.Combine(Home, "Relay.exe") + "\" --startup";
        if (key?.GetValue("RelayWorkspaceSwitcher") is string value && string.Equals(value,legacy,StringComparison.OrdinalIgnoreCase))
            key.SetValue("RelayWorkspaceSwitcher",Startup);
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
        using var one = new Mutex(true, @"Local\RelayWorkspaceSwitcherV2", out var first);
        signal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\RelayWorkspaceSwitcherShowV2");
        var startup = args.Contains("--startup");
        if (!first) { if (!startup) signal.Set(); return; }
        try
        {
            Directory.CreateDirectory(Path.Combine(Data, "GUI"));
            var options = File.Exists(Prefs) ? JsonSerializer.Deserialize<Options>(File.ReadAllText(Prefs), Json) ?? new() : new Options();
            if (!File.Exists(Prefs)) Save(options);
            MigrateStartup();
            var app = new Application();
            var w = new Relay(options, startup);
            ThreadPool.RegisterWaitForSingleObject(signal, (_, _) => w.Dispatcher.BeginInvoke(w.Restore), null, -1, false);
            app.Run(w);
        }
        catch { MessageBox.Show("Extract Codex Multi to a writable folder and make sure Microsoft Edge WebView2 is installed.", "Codex Multi could not open"); }
    }
    Relay(Options options, bool startup)
    {
        prefs = options;
        Title = "Codex Multi";
        Background = System.Windows.Media.Brushes.Black;
        Width = Math.Min(1200, SystemParameters.WorkArea.Width);
        Height = Math.Min(836, SystemParameters.WorkArea.Height);
        MinWidth = Math.Min(760, Width); MinHeight = Math.Min(525, Height);
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        WindowChrome.SetWindowChrome(this, new WindowChrome { CaptionHeight = 0, GlassFrameThickness = new Thickness(0), ResizeBorderThickness = new Thickness(6), CornerRadius = new CornerRadius(0), UseAeroCaptionButtons = false });
        SourceInitialized += (_, _) => { var h = new WindowInteropHelper(this).Handle; int dark = 1; DwmSetWindowAttribute(h, 20, ref dark, 4); };
        Content = view; view.DefaultBackgroundColor = System.Drawing.Color.FromArgb(31, 30, 28);
        tray.Icon = System.Drawing.Icon.ExtractAssociatedIcon(Environment.ProcessPath!); tray.Text = "Codex Multi"; tray.Visible = true;
        var menu = tray.ContextMenuStrip = new F.ContextMenuStrip();
        menu.Items.Add("Open Codex Multi", null, (_, _) => Restore());
        menu.Items.Add("Refresh workspaces", null, (_, _) => _ = Run("refresh"));
        menu.Items.Add("Exit Codex Multi", null, (_, _) => { exit = true; Close(); });
        tray.DoubleClick += (_, _) => Restore();
        StateChanged += (_, _) => { if (IsLoaded && prefs.Tray && WindowState == WindowState.Minimized) Hide(); };
        Closing += (_, e) =>
        {
            if (!exit && prefs.Background) { e.Cancel = true; Hide(); return; }
            if (blocked) { e.Cancel = true; exit = false; Toast("Finishing an account change. Try again shortly."); }
        };
        Closed += (_, _) => { ready = false; clock.Stop(); tray.Dispose(); SetThreadExecutionState(0x80000000); view.Dispose(); };
        clock.Tick += (_, _) => Tick();
        if (startup && prefs.StartMinimized) { ShowActivated = false; WindowState = WindowState.Minimized; }
        Loaded += async (_, _) =>
        {
            if (startup && prefs.StartMinimized && prefs.Tray) Hide();
            try { await Initialize(); } catch { MessageBox.Show("Codex Multi requires the Microsoft Edge WebView2 Runtime. Verify the installation and reopen Relay.", "Relay"); exit = true; Close(); }
        };
    }
    void Restore() { Show(); WindowState = WindowState.Normal; Activate(); }
    async Task Initialize()
    {
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Data, "Browser"));
        await view.EnsureCoreWebView2Async(env);
        var web = view.CoreWebView2;
        web.Settings.AreDevToolsEnabled = false; web.Settings.AreDefaultContextMenusEnabled = false;
        web.Settings.AreHostObjectsAllowed = false; web.Settings.IsStatusBarEnabled = false;
        web.Settings.IsNonClientRegionSupportEnabled = true;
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
            var type = Path.GetExtension(file) switch { ".css" => "text/css", ".js" => "text/javascript", ".svg" => "image/svg+xml", ".woff2" => "font/woff2", _ => "text/html; charset=utf-8" };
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
        Post(new { type = "prefs", prefs, version = VersionName, login = StartupEnabled(), motion = SystemParameters.ClientAreaAnimation, discord = File.Exists(Hook), classic = ClassicRunning(), shared = prefs.Manager != "", watch = Watching });
    }
    void Tick()
    {
        var now = Environment.TickCount64;
        if (now - lastTick < 850) return;
        lastTick = now;
        var active = prefs.Overnight && (DateTime.Now.Hour >= 22 || DateTime.Now.Hour < 8);
        if (active != night) { night = active; if (SetThreadExecutionState(active ? 0x80000001u : 0x80000000u) == 0) Toast("Windows could not keep this computer awake."); }
        if (!busy && prefs.RefreshSeconds > 0 && now >= due) _ = Run("refresh");
        else if (!busy) _ = Live();
        Post(new { type = "tick", night, left = prefs.RefreshSeconds == 0 ? -1 : Math.Max(0, (due - now + 999) / 1000) });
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
                if (prefs.RefreshSeconds>0) due=Environment.TickCount64;
                return;
            case "close": Close(); return;
            case "min": WindowState = WindowState.Minimized; return;
            case "max": WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; return;
            case "repo": Open(Repo); return;
            case "release": Open(Repo + "/releases/latest"); return;
            case "updates": await Updates(); return;
            case "node": Open("https://nodejs.org/en/download"); return;
            case "reports":
                {
                    var folder = Path.Combine(Watching ? prefs.Manager : Data, "Reports"); if (Directory.Exists(folder)) Open(folder); else Toast("Your first report will be saved after a usage refresh."); return;
                }
            case "discord": SetHook(val); OptionsChanged(); return;
            case "settings":
                {
                    var next = param.Deserialize<Options>(Json)!;
                    if (!new[] { 15, 30, 60, 120, 300, 600, 0 }.Contains(next.RefreshSeconds) || !new[] { "Graphite", "Midnight", "Forest", "Paper" }.Contains(next.Theme)) return;
                    bool reset = prefs.RefreshSeconds != next.RefreshSeconds;
                    prefs.Live = next.Live; prefs.Theme = next.Theme; prefs.Motion = next.Motion; prefs.Overnight = next.Overnight; prefs.Alerts = next.Alerts; prefs.Tray = next.Tray; prefs.Background = next.Background; prefs.StartMinimized = next.StartMinimized; prefs.PreferReset = next.PreferReset; prefs.RefreshSeconds = next.RefreshSeconds;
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
                    prefs.Names[param.GetProperty("id").GetInt32().ToString()] = name; Save(prefs); OptionsChanged(); Toast("Display name saved in Codex Multi."); return;
                }
        }
        if (busy) { Toast("Wait for the current refresh to finish."); return; }
        switch (op)
        {
            case "link":
                {
                    using var picker = new F.FolderBrowserDialog { Description = "Select the classic workspace manager folder", UseDescriptionForTitle = true, ShowNewFolderButton = false };
                    if (picker.ShowDialog() != F.DialogResult.OK) return;
                    if (!File.Exists(Path.Combine(picker.SelectedPath, "Profiles", "openai-codex-accounts.json")) || !Directory.Exists(Path.Combine(picker.SelectedPath, "Reports"))) { Toast("Select the folder containing Profiles and Reports."); return; }
                    prefs.Manager = picker.SelectedPath; prefs.Control = false; prefs.Names.Clear(); break;
                }
            case "detach": prefs.Manager = ""; prefs.Control = false; prefs.Names.Clear(); break;
            case "control":
                if (param.GetBoolean() && ClassicRunning()) { Toast("Exit Workspace Switcher from its tray menu first. Then take control here."); return; }
                prefs.Control = param.GetBoolean(); break;
            case "status": case "refresh": await Run(op); return;
            case "order":
            case "threshold":
            case "switch":
            case "automatic":
            case "repair":
            case "reconnect":
            case "direct":
            case "signin":
                if (Watching || ClassicRunning()) { Toast("Exit the classic switcher and enable control in Connection first."); return; }
                if (op == "threshold" && !int.TryParse(val, out _)) return;
                if (op == "switch" && !System.Text.RegularExpressions.Regex.IsMatch(val, @"\A[0-9]{1,6}(:[0-9a-f]{24})?\z")) return;
                await Run(op, val); return;
            default: return;
        }
        Save(prefs); OptionsChanged(); await Run(prefs.RefreshSeconds > 0 ? "refresh" : "status");
    }
}
