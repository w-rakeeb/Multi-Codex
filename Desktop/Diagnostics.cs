using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json.Nodes;
using System.Windows;
using Microsoft.Win32;

partial class Relay
{
    static string ThisBuild => Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion?.Split('+').LastOrDefault() ?? "";
    static string LogDir => Path.Combine(Data, "Logs");
    static bool RouterStartup()
    {
        using var k = Registry.CurrentUser.OpenSubKey(RunKey);
        return string.Equals(k?.GetValue(RouterKey) as string, RouterCommand, StringComparison.OrdinalIgnoreCase);
    }
    string healthSummary = "";
    int seenRotations = -1, lastFailures = -1;
    DateTime lastSweep;
    void LogEvent(string code)
    {
        if (!prefs.Diagnostics) return;
        try
        {
            var now = DateTime.UtcNow;
            var dir = Directory.CreateDirectory(LogDir);
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) return;
            if (lastSweep != now.Date)
            {
                foreach (var f in dir.EnumerateFiles("Multi-Codex-????-??-??.log"))
                    if ((f.Attributes & FileAttributes.ReparsePoint) == 0 && f.LastWriteTimeUtc < now.Date.AddDays(-6)) f.Delete();
                lastSweep = now.Date;
            }
            var file = new FileInfo(Path.Combine(LogDir, $"Multi-Codex-{now:yyyy-MM-dd}.log"));
            if (file.Exists && (file.Length > 524100 || (file.Attributes & FileAttributes.ReparsePoint) != 0)) return;
            File.AppendAllText(file.FullName, $"{now:O}  {VersionName}  {code}{Environment.NewLine}");
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
    // Only local counters and fixed labels. Never log renderer values, paths, URLs or exception messages.
    void Track(JsonNode data)
    {
        var engine = data["engine"];
        int count = data["rows"]?.AsArray().Count ?? 0;
        int valid = data["rows"]?.AsArray().Count(x=>x?["valid"]?.GetValue<bool>() == true) ?? 0;
        int rotations = engine?["rotations"]?.GetValue<int>() ?? 0;
        int requests = engine?["requests"]?.GetValue<int>() ?? 0;
        int sockets = engine?["sockets"]?.GetValue<int>() ?? 0;
        var route = data["route"]?.GetValue<string>() switch { "Connected" => "Connected", "Direct" => "Direct", _ => "Offline" };
        if (seenRotations >= 0 && rotations > seenRotations) LogEvent($"Workspace changed. Switch count {rotations}");
        if (lastFailures != count-valid) LogEvent($"Readings available {valid}/{count}");
        lastFailures = count-valid;
        seenRotations = rotations;
        healthSummary = $"Multi Codex {VersionName} · Windows {Environment.OSVersion.Version}\n{DateTime.UtcNow:O}\nRouter {route}\nRouter startup {RouterStartup()}\nWorkspaces with readings {valid}/{count}\nRequests {requests}\nOpen connections {sockets}\nSwitches {rotations}";
    }
}
