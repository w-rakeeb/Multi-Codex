using System;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;

partial class Relay
{
    const string RouterKey = "MultiCodexRouter";
    static string RouterCommand => "\"" + Environment.ProcessPath + "\" --router";

    static void EnsurePrivateProfiles()
    {
        var dir = new DirectoryInfo(Path.Combine(Data, "Profiles"));
        if (dir.Exists)
        {
            if ((dir.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException();
            return;
        }
        var rules = new DirectorySecurity();
        rules.SetAccessRuleProtection(true, false);
        var user = WindowsIdentity.GetCurrent().User!;
        rules.SetOwner(user);
        foreach (var owner in new[] { user, new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null) })
            rules.AddAccessRule(new FileSystemAccessRule(owner, FileSystemRights.FullControl,
                InheritanceFlags.ObjectInherit | InheritanceFlags.ContainerInherit, PropagationFlags.None, AccessControlType.Allow));
        dir.Create(rules);
    }

    static int BackgroundCommand(string command)
    {
        try
        {
            if (command == "--vault-seal" || command == "--vault-open") return Vault(command == "--vault-seal");
            if (command == "--router")
            {
                if (!File.Exists(Path.Combine(Data, "Profiles", "connection.json"))) return 2;
                var start = new ProcessStartInfo(BundledNode)
                { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Data };
                start.ArgumentList.Add(Path.Combine(Home, "App", "Connection.cjs"));
                start.Environment["RELAY_DATA"] = Data;
                start.Environment["RELAY_MANAGER"] = "";
                start.Environment["RELAY_VIEW"] = "0";
                start.Environment.Remove("NODE_OPTIONS");
                start.Environment.Remove("NODE_PATH");
                using var proc = Process.Start(start)!;
                proc.WaitForExit();
                return proc.ExitCode;
            }
            using var key = Registry.CurrentUser.OpenSubKey(RunKey, command != "--router-check");
            if (key == null) return 1;
            var existing = key.GetValue(RouterKey);
            if (existing != null && !string.Equals(existing as string, RouterCommand, StringComparison.OrdinalIgnoreCase)) return 1;
            if (command == "--router-check") return existing == null ? 2 : 0;
            if (command == "--router-register") key.SetValue(RouterKey, RouterCommand);
            else if (command == "--router-unregister") key.DeleteValue(RouterKey, false);
            else return 1;
            return 0;
        }
        catch { return 1; }
    }
}
