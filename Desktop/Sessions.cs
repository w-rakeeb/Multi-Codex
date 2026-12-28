using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32;

partial class Relay
{
    // Headless helper for the bundled engine. No profile file, log, browser or
    // GUI is opened by this mode. All input/output stays on inherited pipes.
    static int Vault(bool protect)
    {
        try
        {
            using var input = Console.OpenStandardInput();
            using var output = Console.OpenStandardOutput();
            using var document = JsonDocument.Parse(input);
            var values = new List<string?>();
            foreach (var item in document.RootElement.EnumerateArray())
            {
                var reference = item.GetProperty("ref").GetString()!;
                if (!Regex.IsMatch(reference, @"\A[0-9a-f]{24}\z")) return 1;
                var entropy = Encoding.ASCII.GetBytes("Multi Codex v1/" + reference);
                byte[] bytes = item.GetProperty("value").GetBytesFromBase64();
                try
                {
                    var transformed = protect
                        ? ProtectedData.Protect(bytes, entropy, DataProtectionScope.CurrentUser)
                        : ProtectedData.Unprotect(bytes, entropy, DataProtectionScope.CurrentUser);
                    values.Add(Convert.ToBase64String(transformed));
                    CryptographicOperations.ZeroMemory(transformed);
                }
                catch (CryptographicException) when (!protect) { values.Add(null); }
                finally { CryptographicOperations.ZeroMemory(bytes); }
            }
            JsonSerializer.Serialize(output, values);
            return 0;
        }
        catch { return 1; }
    }

    // Discover the signed desktop installation. Never run a binary found in
    // an imported profile folder or through a project-controlled PATH entry.
    static string CodexPath()
    {
        var packages = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "WindowsApps");
        string? Candidate(string? file)
        {
            if (file == null || !file.StartsWith(packages + "\\", StringComparison.OrdinalIgnoreCase) ||
                !Regex.IsMatch(Path.GetRelativePath(packages,file),
                    @"\AOpenAI\.Codex_[0-9.]+_(?:x64|arm64)__2p2nqsd0c76g0\\app\\resources\\codex\.exe\z", RegexOptions.IgnoreCase))
                return null;
            return File.Exists(file) ? file : null;
        }
        foreach (var p in Process.GetProcessesByName("codex"))
            using (p)
                try { if (Candidate(p.MainModule?.FileName) is string found) return found; }
                catch (Exception) { }
        // The Microsoft Store may restrict directory enumeration to the
        // package manager. Query only the current user's registered package.
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"))
        { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        foreach (var arg in new[] { "-NoProfile", "-NonInteractive", "-Command",
            "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation" }) info.ArgumentList.Add(arg);
        using var child = Process.Start(info)!;
        if (!child.WaitForExit(12000)) { child.Kill(true); throw new IOException(); }
        var folder = child.StandardOutput.ReadToEnd().Trim();
        if (child.ExitCode != 0 || string.IsNullOrEmpty(folder)) throw new IOException();
        return Candidate(Path.Combine(folder, @"app\resources\codex.exe")) ?? throw new IOException();
    }

    CancellationTokenSource? signingIn;
    async Task Login(string target)
    {
        if (signingIn != null) return;
        if (target.Length > 0 && !Regex.IsMatch(target, @"\A[0-9a-f]{24}\z")) return;
        using var cancel = CancellationTokenSource.CreateLinkedTokenSource(shutdown.Token);
        signingIn = cancel;
        cancel.CancelAfter(TimeSpan.FromMinutes(6));
        Post(new { type = "login", active = true });
        bool success = false;
        string savedRef = "";
        LogEvent("Sign-in started");
        string message = "Sign-in could not finish. Check your browser and try again.";
        try
        {
            var info = Setup(true);
            try { info.Environment["MULTI_CODEX_CLIENT"] = await Task.Run(CodexPath, cancel.Token); }
            catch { message = "Install or open the Microsoft Store version of Codex to sign in."; return; }
            info.ArgumentList.Add(target);
            info.RedirectStandardInput = true;
            using var child = Process.Start(info)!;
            _ = child.StandardError.BaseStream.CopyToAsync(Stream.Null);
            try
            {
                var link = await child.StandardOutput.ReadLineAsync(cancel.Token);
                if (!Uri.TryCreate(link, UriKind.Absolute, out var url) || url.Scheme != "https" ||
                    !url.IsDefaultPort || url.UserInfo != "" ||
                    url.Host is not ("auth.openai.com" or "chatgpt.com" or "auth.chatgpt.com"))
                    throw new InvalidDataException();
                Open(url.AbsoluteUri);
                Post(new {type="loginStep", stage="browser"});
                await child.WaitForExitAsync(cancel.Token);
                success = child.ExitCode == 0;
                if (success) {
                    var value = await child.StandardOutput.ReadLineAsync();
                    if (value != null && Regex.IsMatch(value, @"\A[0-9a-f]{24}\z")) savedRef = value;
                }
                if (child.ExitCode == 3) message = "That sign-in belongs to a different workspace. No changes saved.";
            }
            finally
            {
                if (!child.HasExited)
                {
                    child.StandardInput.Close();
                    using var cleanup = new CancellationTokenSource(4000);
                    try { await child.WaitForExitAsync(cleanup.Token); }
                    catch (OperationCanceledException) { if (!child.HasExited) child.Kill(true); }
                }
            }
        }
        catch (OperationCanceledException) { message = "Sign-in cancelled."; }
        catch { }
        finally
        {
            signingIn = null;
            if (ready)
            {
                LogEvent(success ? "Sign-in saved" : cancel.IsCancellationRequested ? "Sign-in cancelled" : "Sign-in unsuccessful");
                Post(new { type = "login", active = false, success, savedRef, message = success ? "" : message });
                if (success)
                {
                    while (busy && ready) await Task.Delay(50);
                    if (ready) await Run("added");
                    if (ready) await RefreshAll();
                }
            }
        }
    }
}
