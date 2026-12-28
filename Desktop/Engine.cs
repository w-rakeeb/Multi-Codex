using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using System.Linq;
using System.Windows;
using F = System.Windows.Forms;

partial class Relay
{
    const string Repository = "w-rakeeb/Multi-Codex";
    const string Repo = "https://github.com/" + Repository;
    static string Hook => Path.Combine(Data, "GUI", "alerts.bin");
    static readonly HttpClient client = new(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(15) };
    async Task Updates()
    {
        try
        {
            Version latest;
            string? notes;
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Get, "https://api.github.com/repos/" + Repository + "/releases/latest");
                request.Headers.UserAgent.ParseAdd("Multi-Codex/" + VersionName);
                using var response = await client.SendAsync(request);
                response.EnsureSuccessStatusCode();
                using var json = JsonDocument.Parse(await response.Content.ReadAsStreamAsync());
                latest = Version.Parse(json.RootElement.GetProperty("tag_name").GetString()!.TrimStart('v'));
                notes = json.RootElement.GetProperty("body").GetString();
            }
            catch (Exception error) when (error is HttpRequestException or TaskCanceledException or JsonException or FormatException)
            {
                // Some networks share GitHub's anonymous API allowance. Ask the same
                // repository for its public release redirect without following it.
                using var request = new HttpRequestMessage(HttpMethod.Head, Repo + "/releases/latest");
                request.Headers.UserAgent.ParseAdd("Multi-Codex/" + VersionName);
                using var response = await client.SendAsync(request);
                var destination = response.Headers.Location?.AbsoluteUri;
                const string prefix = Repo + "/releases/tag/v";
                if ((int)response.StatusCode is not (301 or 302 or 307 or 308) ||
                    destination == null || !destination.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("No trusted release redirect");
                latest = Version.Parse(destination[prefix.Length..]);
                notes = "Version confirmed on GitHub. Open Releases for the full notes.";
            }
            Post(new { type = "update", version = latest.ToString(), newer = latest > Version.Parse(VersionName), notes });
        }
        catch
        {
            Post(new { type = "update", error = "GitHub could not verify the latest release. Try again later or open Releases." });
        }
    }
    static bool Valid(string value) => System.Text.RegularExpressions.Regex.IsMatch(value, @"\Ahttps://discord\.com/api/webhooks/[0-9]+/[A-Za-z0-9_.-]+\z");
    void SetHook(string value)
    {
        if (value == "") { File.Delete(Hook); Toast("Discord notifications disabled."); return; }
        if (!Valid(value)) { Toast("Enter a valid Discord channel webhook."); return; }
        File.WriteAllBytes(Hook, ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.CurrentUser)); Toast("Private webhook saved for this Windows user.");
    }
    async Task Notify(string[] events)
    {
        try
        {
            var url = Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(Hook), null, DataProtectionScope.CurrentUser));
            if (!Valid(url)) return;
            var msg = JsonSerializer.Serialize(new { content = "Multi Codex\n" + string.Join("\n", events.Take(10)), allowed_mentions = new { parse = Array.Empty<string>() } });
            using var body = new StringContent(msg, Encoding.UTF8, "application/json");
            using var response = await client.PostAsync(url, body); response.EnsureSuccessStatusCode();
        }
        catch { Toast("Discord could not deliver the latest events."); }
    }
    ProcessStartInfo Setup(bool login, bool observer)
    {
        var start = new ProcessStartInfo(Node) { WorkingDirectory = Data, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8 };
        start.Environment["RELAY_DATA"] = Data;
        start.Environment["RELAY_MANAGER"] = observer ? prefs.Manager : "";
        start.Environment["RELAY_VIEW"] = observer ? "1" : "0";
        start.Environment.Remove("NODE_OPTIONS");
        start.Environment.Remove("NODE_PATH");
        start.ArgumentList.Add(Path.Combine(Home, "App", login ? "Signin.cjs" : "GuiBridge.cjs"));
        return start;
    }
    async Task Run(string action, string value = "")
    {
        if (!ready || busy) return;
        revision++;
        busy = true; blocked = action is not ("status" or "refresh" or "checked");
        if (action == "refresh" || due == long.MaxValue) due = Environment.TickCount64 + prefs.RefreshSeconds * 1000L;
        Post(new { type = "busy", action });
        try
        {
            await CheckClassic();
            if (!ready) return;
            var observer = Watching;
            if (blocked && ((observer && action != "import") || classic))
            {
                Post(new { type = "failure", text = "Close the previous switcher and import the profiles in Connection first." });
                return;
            }
            if (observer && action == "checked") action = "refresh";
            if (!File.Exists(Node)) { Post(new { type = "failure", node = true, text = "Extract the complete Multi Codex release to restore the local runtime." }); return; }
            var data = await Request(action, action == "import" ? prefs.Manager : value, action != "import" && observer);
            if (!ready) return;
            if (data["error"] != null) { Post(new { type = "failure", text = data["error"]!.GetValue<string>() }); return; }
            if (action == "import")
            {
                prefs.Manager = ""; prefs.Control = false; prefs.Names.Clear(); Save(prefs); OptionsChanged();
                due = Environment.TickCount64;
            }
            if (action == "forgetProfile") { prefs.Names.Remove(value); Save(prefs); OptionsChanged(); }
            var route = data["route"]!.GetValue<string>();
            var pin = data["pin"]!.GetValue<int>();
            var index = pin >= 0 ? pin : data["routed"]!.GetValue<int>();
            tray.Text = "Multi Codex · " + route + (pin >= 0 ? " · Manual" : " · Automatic");
            if (prefs.Alerts && lastRoute == "Connected" && route == "Offline") tray.ShowBalloonTip(5000, "Multi Codex", "The local router is offline.", F.ToolTipIcon.Warning);
            lastRoute = route;
            var row = data["rows"]!.AsArray().FirstOrDefault(r => r?["id"]?.GetValue<int>() == index);
            bool low = row != null && new[] { "short", "week" }.Any(x => row[x]?.GetValue<double>() is >= 0 and <= 10);
            if (low && index != warned && prefs.Alerts && route == "Connected" && (action == "refresh" || action == "checked")) tray.ShowBalloonTip(4500, "Low allowance", "Workspace #" + (index + 1) + " has 10% or less remaining.", F.ToolTipIcon.Warning);
            warned = low ? index : -1;
            if (data["events"] is JsonArray a && a.Count > 0 && File.Exists(Hook)) _ = Notify(a.Select(x => x!.GetValue<string>()).ToArray());
            AttachResetClock(data);
            haveSnapshot = true;
            if (action == "status" || action == "refresh" || action == "checked") OptionsChanged();
            var payload = await Task.Run(() => JsonSerializer.Serialize(new { type = "data", action, data }));
            if (ready) view.CoreWebView2.PostWebMessageAsJson(payload);
        }
        catch { Post(new { type = "failure", text = "Could not read workspace data. Verify the selected folder, Node.js and the engine files." }); }
        finally
        {
            if (Environment.TickCount64 >= due) due = Environment.TickCount64 + prefs.RefreshSeconds * 1000L;
            busy = blocked = false; Post(new { type = "done" });
        }
    }
}
