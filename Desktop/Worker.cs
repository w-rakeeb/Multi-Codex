using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

partial class Relay
{
    // The manager's modules stay warm. Only the GUI owns the stdio pipes.
    // No TCP listener, file containing commands, or background service.
    readonly SemaphoreSlim pipe = new(1, 1);
    Process? worker;
    string workerScope = "";
    bool probing;
    bool checkingSmartStart;
    long smartStartDue;
    readonly CancellationTokenSource shutdown = new();
    long nextLiveCheck;

    void EndWorker()
    {
        var old = Interlocked.Exchange(ref worker, null);
        if (old == null) return;
        try { old.StandardInput.Close(); }
        catch (Exception) { }
        old.Dispose();
    }

    async Task<JsonNode> Request(string action, string value)
    {
        var info = Setup(false);
        var scope = Profiles;
        var timeout = action is "live" or "status" ? 12000 : 210000;
        var token = shutdown.Token;
        return await Task.Run(async () =>
        {
            await pipe.WaitAsync(token);
            try
            {
                token.ThrowIfCancellationRequested();
                if (worker == null || worker.HasExited || workerScope != scope)
                {
                    EndWorker();
                    info.RedirectStandardInput = true;
                    info.StandardInputEncoding = new UTF8Encoding(false);
                    info.ArgumentList.Add("--worker");
                    worker = Process.Start(info) ?? throw new IOException("Engine startup failed.");
                    workerScope = scope;
                    // Drain stderr without retaining anything from the manager.
                    _ = worker.StandardError.BaseStream.CopyToAsync(Stream.Null);
                }
                var engine = worker;
                using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
                deadline.CancelAfter(timeout);
                await engine.StandardInput.WriteLineAsync(JsonSerializer.Serialize(new { op = action, val = value }));
                await engine.StandardInput.FlushAsync(deadline.Token);
                var reply = await engine.StandardOutput.ReadLineAsync(deadline.Token);
                return JsonNode.Parse(reply ?? throw new EndOfStreamException()) ?? throw new InvalidDataException();
            }
            catch
            {
                // Never retry a write whose outcome is unknown. Read fresh state next time.
                EndWorker();
                throw;
            }
            finally { pipe.Release(); }
        }, token);
    }

    async Task CheckSmartStart(long now)
    {
        if (!ready || checkingSmartStart || now < smartStartDue || !File.Exists(Node)) return;
        smartStartDue = now + 60000;
        checkingSmartStart = true;
        try { await RunNetworkHelper("SmartStart.cjs", shutdown.Token); }
        catch (Exception) { }
        finally { checkingSmartStart = false; }
    }

    async Task<bool> RunNetworkHelper(string script, CancellationToken token = default)
    {
        var info = Setup(false);
        info.ArgumentList.Clear();
        info.ArgumentList.Add(Path.Combine(Home, "App", script));
        using var child = Process.Start(info)!;
        var output = child.StandardOutput.BaseStream.CopyToAsync(Stream.Null);
        var errors = child.StandardError.BaseStream.CopyToAsync(Stream.Null);
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(token);
        limit.CancelAfter(95000);
        try { await child.WaitForExitAsync(limit.Token); }
        catch (OperationCanceledException)
        {
            if (!child.HasExited) child.Kill(true);
            return false;
        }
        await Task.WhenAll(output, errors);
        return child.ExitCode == 0;
    }

    // The slow network check is isolated from policy edits. Only its completion is
    // serialized with edits, so a delayed response cannot replace a newer choice.
    async Task RefreshAll()
    {
        if (!ready || probing || busy) return;
        if (!File.Exists(Node)) { await Run("status"); return; }
        var scope = Profiles;
        var floor = prefs.RefreshSeconds;
        probing = true;
        due = Environment.TickCount64 + floor * 1000L;
        Post(new { type = "probe", active = true });
        var ok = false;
        try
        {
            if (!ready || scope != Profiles) return;
            try
            {
                ok = !File.Exists(Path.Combine(scope, "workspaces.json")) || await RunNetworkHelper("Usage.cjs");
            }
            catch { ok = false; }
            while (ready && busy) await Task.Delay(60);
            if (ready && scope == Profiles)
                await Run("checked", ok ? "ok" : "failed");
        }
        finally
        {
            probing = false;
            if (Environment.TickCount64 >= due) due = Environment.TickCount64 + prefs.RefreshSeconds * 1000L;
            Post(new { type = "probe", active = false });
        }
    }
}
