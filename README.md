# Codex Multi

A Windows desktop app for monitoring five-hour and weekly Codex allowances and deciding which workspace handles new requests.

[Download the Windows x64 ZIP](https://github.com/w-rakeeb/Workspace-Switcher/releases/latest) · [Report a problem](https://github.com/w-rakeeb/Workspace-Switcher/issues)

![Codex Multi in Graphite with a six-hour allowance chart and five workspaces](Media/Workspaces.png)

The screenshot uses fictional profiles and illustrative readings. The installed app reads local workspace data.

## Start here

1. Extract the complete ZIP into a writable folder on Windows 10 or 11 x64. Use a stable path. Keep the files together.
2. Run **Codex Multi.exe**. The release includes .NET and Node.js. If the window cannot start, install the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Choose **Sign in** to open the Codex sign-in flow. Use only workspaces you are authorized to use. Add further profiles from **Connection**.
4. To route desktop requests, finish ongoing work, select **Connection → Reconnect** and reopen the desktop client. To undo the binding, select **Use direct mode** and restart the client.

Use **Updates → Check for updates** to query the latest stable release on GitHub. If the API is unavailable, Codex Multi checks the public release redirect for this repository. Review the notes before downloading. Exit Codex Multi from the tray before upgrading. Back up your private Data folder, keep your installation path stable and replace only application files. The Windows build is unsigned.

### Upgrading from Relay

Quit Relay from the tray and back up **Data**. Extract the files from the **Codex Multi** folder into the same installation directory, beside your existing **Data**. Run **Codex Multi.exe**. This preserves your router paths, preferences and observations. The app migrates the startup entry for Relay.exe in that same directory. Replace desktop shortcuts that still open Relay.exe.

### Already using the classic manager?

Choose **Connection → Open folder** and select your trusted manager directory containing Profiles and Reports. Codex Multi opens a read-only live view of existing readings. The classic manager must have recorded at least one refresh. Codex Multi does not import your saved sign-ins into a second store.

To control the same profiles, exit the classic app using its tray menu and choose **Connection → Take control**. Changes to routing and thresholds now affect those shared profiles. Keep only one manager in control, including at sign-in. Returning to live view does not undo changes you made. Disconnecting the folder only changes the selected source.

## Read the dashboard

- **Live updates** watches local router and usage files about once a second. A change appears after the router records it. This does not measure individual tokens. **Settings → Full refresh interval** controls the separate check of every saved workspace, including idle profiles. Manual checks can be combined with local updates.
- **Allowance remaining** plots each workspace's five-hour and weekly readings at their observation times, using a stepped line and a dashed comparison. Choose 1, 6 or 24 hours. Hover or focus the chart and press the arrow keys to inspect values. Gaps represent periods without usable readings.
- **Last used** identifies the workspace used for the most recent request. The router chooses again when a new request arrives.
- **Pin** selects a workspace and pauses automatic switching across projects. **Switch** moves the pin. **Unpin** resumes automatic switching. The **Automatic** toggle beside the threshold can also pin the last workspace or resume automatic routing.
- Select a workspace or its three-dot button to inspect reset times, rename it in Codex Multi or pin it. **Routing** controls priorities, exclusions, and the threshold for both usage windows. Drag a handle or use the arrows. The router supports nine ordered priority levels. Additional rows share the last level.
- The reset preference waits until all monitored workspaces reach their limits. A fresh reading above both thresholds can then give a recovered profile priority. A reset alone will not activate this preference while capacity remains.
- **Activity** and **Reports** summarize sampled usage. Estimates need five minutes of measured changes. A gap in monitoring can miss a switch. No control in Codex Multi guarantees completion of an interrupted request.
- **Overnight** runs from 10 PM to 8 AM in local time. When enabled, it requests that Windows stay awake while Codex Multi runs. With automatic refresh and control enabled, it checks for stopped routers and writes a local report after 8 AM. Keep Codex open for local scheduled work. Codex Multi does not replay failed jobs.
- **Settings** offers Graphite, Midnight, Forest and Paper. Keyboard shortcuts include Ctrl+, for settings, F5 for refresh and Escape to dismiss dialogs. Windows reduced-motion preferences take precedence.

![Routing priority and switch settings](Media/Routing.png)

## Local storage and network access

Codex Multi stores settings, usage snapshots, embedded browser files and its own profile store in **Data** beside the executable. Treat that folder as private. The manager may contain credential material. Do not upload Data, report files, authentication URLs or webhook URLs in issues.

The local engine uses [codex-multi-auth](https://github.com/ndycode/codex-multi-auth) to access configured accounts and run its loopback router. Desktop binding changes the Codex configuration and creates a router startup entry. Use direct mode before removing a bound installation. The app reads local scheduler metadata for status summaries. GitHub update checks are on demand. Optional Discord alerts use a webhook protected by Windows for the current user. Codex Multi sends event summaries using profile numbers. No webhook is configured by default.

## Build and test

Use PowerShell 7 on Windows x64, .NET SDK 8, and Node.js 24 with npm.

```powershell
./build.ps1
```

The build installs locked dependencies without package install scripts, tests the engine in a separate directory, publishes a self-contained Windows host and creates a ZIP in **build**. The web interface, Geist and Phosphor icons are embedded in the desktop assembly. Runtime and asset notices ship with the package.

The app embeds [Geist](https://github.com/vercel/geist-font) and [Phosphor](https://github.com/phosphor-icons/core). Their licenses are in **Media** and in the release notices.

Codex Multi is independent software and is not affiliated with OpenAI.
