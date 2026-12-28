using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Threading;

// The router's millisecond timestamps stay in UTC. Windows supplies both the
// time zone at the reset instant (including DST) and the user's short-time
// pattern, which can differ from the browser's locale defaults.
internal static class ResetClock
{
    internal sealed record Stamp(string time, string day, string date);

    internal static Dictionary<long, Stamp> Format(
        IEnumerable<long> instants, TimeZoneInfo zone, CultureInfo culture)
    {
        var result = new Dictionary<long, Stamp>();
        foreach (var ms in instants)
        {
            if (ms <= 0 || ms > 253402300799999L || result.ContainsKey(ms)) continue;
            var local = TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(ms), zone);
            result[ms] = new Stamp(local.ToString("t", culture),
                local.ToString("ddd", culture), local.ToString("d", culture));
        }
        return result;
    }
}

partial class Relay
{
    const int WmTimeChange = 0x001e, WmSettingChange = 0x001a;
    readonly HashSet<long> resetInstants = new();
    bool clockUpdateQueued;

    Dictionary<long, ResetClock.Stamp> FormatResets() =>
        ResetClock.Format(resetInstants, TimeZoneInfo.Local, CultureInfo.CurrentCulture);

    void AttachResetClock(JsonNode packet)
    {
        if (packet["rows"] is not JsonArray rows) return;
        resetInstants.Clear();
        foreach (var row in rows)
        {
            Add(row?["shortReset"]);
            Add(row?["weekReset"]);
        }
        packet["resetClock"] = JsonSerializer.SerializeToNode(FormatResets());

        void Add(JsonNode? node)
        {
            if (node is JsonValue value && value.TryGetValue<long>(out var ms) && ms > 0)
                resetInstants.Add(ms);
        }
    }

    void RefreshWindowsClock()
    {
        if (clockUpdateQueued) return;
        clockUpdateQueued = true;
        Dispatcher.BeginInvoke(DispatcherPriority.Background, new Action(() =>
        {
            clockUpdateQueued = false;
            TimeZoneInfo.ClearCachedData();
            CultureInfo.CurrentCulture.ClearCachedData();
            // Reformat the current readings without a network request, even
            // when automatic refresh is disabled.
            if (ready) Post(new { type = "resetClock", resetClock = FormatResets() });
        }));
    }
}
