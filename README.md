# Multi Codex

Multi Codex is the new name for Codex Multi. Monitor five-hour and weekly Codex allowances on Windows. Set a workspace order, skip individual accounts or choose which eligible workspace to use next while keeping automatic switching on.

[Download the Windows x64 ZIP](https://github.com/w-rakeeb/Workspace-Switcher/releases/latest) · [Report a problem](https://github.com/w-rakeeb/Workspace-Switcher/issues)

![Multi Codex in Presence with a six-hour allowance chart and five workspaces](Media/Workspaces.png)

The screenshots use fictional profiles and illustrative readings. The installed app reads local workspace data.

## Start here

1. Extract the complete ZIP into a writable folder on Windows 10 or 11 x64. Use a stable path. Keep the files together.
2. Run **Multi Codex.exe**. The release includes .NET and Node.js. If the window cannot start, install the [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Choose **Sign in** to open the Codex sign-in flow. Use only workspaces you are authorized to use. Add more workspaces with the plus button on Overview.
4. To route desktop requests, finish ongoing work, select **Settings → Connection → Reconnect** and reopen the desktop client. To undo the binding, select **Use direct mode** and restart the client.

Use **Settings → Updates → Check for updates** to query the latest stable release on GitHub. If the API is unavailable, Multi Codex checks the public release redirect for this repository. Review the notes before downloading. Exit Multi Codex from the tray before upgrading. Back up your private Data folder, keep your installation path stable and replace only application files. The Windows build is unsigned.

### Upgrading from Codex Multi or Relay

1. Exit the previous app from the tray and back up **Data**. Keep the existing installation folder because your router may refer to its path.
2. Open the **Multi Codex** folder inside the new ZIP. Copy its contents beside your existing **Data** folder. Keep your private files in place.
3. Run **Multi Codex.exe**. The app recognizes the previous automatic startup command for **Codex Multi.exe** or **Relay.exe** in this folder. It leaves disabled startup and custom commands alone.
4. Replace shortcuts to the previous executable. Check your workspace list and startup preference before retiring the old executable.

The blue Codex logo appears beside workspace names. The black icon with a purple underscore identifies the Windows app in the title bar, tray and taskbar. Both images are bundled locally.

### Already using the classic manager?

Choose **Settings → Connection → Open folder** and select your trusted manager directory containing Profiles and Reports. Multi Codex opens a read-only live view of existing readings. The classic manager must have recorded at least one refresh. Multi Codex does not import your saved sign-ins into a second store.

To control the same profiles, exit the classic app using its tray menu and choose **Settings → Connection → Take control**. Changes to routing and thresholds now affect those shared profiles. Keep only one manager in control, including at sign-in. **Switch to read-only** stops further edits and preserves the current routing settings. Disconnecting the folder only changes the selected source.

## Resize and arrange the window

Windows draws the border, title bar and window buttons. Drag any edge or corner to resize. Double-click the title bar to maximize or restore. On Windows 11 the title bar follows the app theme unless Windows is using a contrast theme. Multi Codex remembers the display, position, size and maximized state. If that display disappears, the saved window fits the available work area.

- **Ctrl + 0** or **Settings → Appearance → Reset size** centers the window on the current display and returns to the default size.
- The minimum window is **376 × 278** at 100% display scaling. Narrow layouts put both allowance meters below each name. Short layouts move the graph behind a chart button. Scroll for additional workspaces.
- Each five-hour and weekly countdown shows the local reset time beside it. Multi Codex uses the Windows time zone and short time format. Hover over the countdown or open the workspace for the full date and time. A missing reading shows **Reset unknown**. An elapsed countdown shows **Awaiting reset** until the next confirmed reading.
- Tall windows show upcoming resets in local time and recent activity when space permits. Click a reset to inspect that workspace. A reset time is an estimate. Auto waits for confirmed allowance before selecting a recovered workspace.

<details>
<summary>Compact window in Presence</summary>

![Compact workspace list with five accounts and a chart](Media/Compact.png)

</details>

## Preview a theme

In **Settings → Appearance**, choose **History** to see your six-hour chart or **Workspaces** to compare current allowances. Hover over a palette or use the arrow keys to preview it. Click or press Enter to apply it. Your selection is saved locally.

Choose Graphite, Midnight, Forest, Paper, Presence, Tide or Aubergine. Presence uses the neutral dark palette from Codex Presence. Tide pairs a deep blue background with sea green and peach. Aubergine uses plum with rose and gold.

## Choose a workspace

| On Overview | What it does |
| --- | --- |
| **Use now** | Gives one eligible workspace temporary priority for new requests. Auto stays on. The saved list stays in place. |
| **Clear** | Ends temporary priority early and restores the saved order. |
| **Pin** | Pauses Auto and keeps new requests on one workspace. The pin icon is next to Use now. |
| **Unpin** | Resumes Auto. **Use in Auto** resumes Auto on a different eligible workspace in one step. |
| **Auto** switch in a row | Includes or skips just this workspace. Skipped accounts remain available for manual pinning. Keep at least one enabled workspace in Auto. |
| **Automatic** above the list | Controls automatic switching across projects. Turning it off pins the selected workspace. |
| **Switch at** | Changes the threshold for both windows. The default is 5% remaining. The router can move on as soon as either window reaches that value. |

The router makes a decision on each **new request**. It cannot transfer an in-flight request, replay interrupted work or change the account shown by the desktop login. **Last used** comes from the router. **Next request** shows a requested priority before the router confirms use. Health checks, cooldowns and available usage still apply. Only workspaces with fresh allowance above the threshold can be selected.

### Order and recovery

- Drag a row by its handle, click the number for a move menu, or focus the handle and press **Alt + ↑ / ↓**. **Settings → Routing** also provides move buttons and per-account controls.
- **In order** starts with the first eligible account. Moving a row selects this mode. If Auto has moved down the list, a reset on an earlier account leaves the healthy fallback in use while Multi Codex monitors it. The router supports nine priority levels. Additional positions share the last level.
- **Adaptive** gives included accounts equal priority and keeps the saved positions for later. **Business first** and **Restore sign-in order** are available in the same menu.
- **Use now** ends at the next threshold or allowance reset. Choosing another account, excluding the selection or pinning a workspace also clears it.
- **Prefer newly reset accounts** waits until all included accounts reach their limits. It gives priority to a recovered account after a fresh check confirms capacity. It leaves a healthy pool alone.

![Routing settings with an ordered list and per-account switches](Media/Routing.png)

## Live usage and background operation

The small mark in each allowance bar shows the switching threshold for that workspace. Each applicable allowance must be above its threshold to qualify for Auto.

- **Live** watches local router and usage changes about once a second. **Settings → General → Refresh interval** controls separate checks of every workspace, including idle accounts. The countdown beside Refresh shows when the next check is due. Manual refresh and local live updates work independently.
- Click a workspace name or expand the chart to inspect exact reset times and 1, 6 or 24 hours of usage. Both series use the time each reading was observed. A solid line tracks the five-hour allowance. A dashed line tracks the weekly allowance. Gaps indicate missing data. Hover or focus the chart and press the arrow keys to inspect readings.
- **Activity** groups changes by day. **Reports** shows the last 24 hours of observed usage in percentage points. Select a workspace name to see its history. Time to threshold uses up to an hour of recent activity and needs at least five minutes of readings. Gaps in monitoring can hide changes.
- The local router runs independently. **Keep Multi Codex open or in the tray** for live updates, background quota checks, temporary priority cleanup, reset preference, alerts and reporting. To quit, right-click the tray icon and choose **Exit Multi Codex**.
- **Settings → Overnight** can keep Windows awake from 10 PM to 8 AM local time. With automatic refresh and control enabled, the app watches for a stopped router and writes a local morning report. Keep Codex open for local scheduled work. Scheduling and linked services may still depend on the signed-in account.
- **Ctrl + ,** opens settings. **F5** refreshes the workspaces. **Escape** closes menus or dialogs and returns to Overview from a secondary page. Windows reduced-motion preferences take precedence.

## Local storage and network access

Multi Codex stores settings, usage snapshots, embedded browser files and its own profile store in **Data** beside the executable. The saved window geometry lives in **Data/GUI/window.json**. Treat the entire Data folder as private. The manager may contain credential material. Do not upload Data, report files, authentication URLs or webhook URLs in issues.

The local engine uses [codex-multi-auth](https://github.com/ndycode/codex-multi-auth) to access configured accounts and run its loopback router. Desktop binding changes the Codex configuration and creates a router startup entry. Use direct mode before removing a bound installation. The app reads local scheduler metadata for status summaries. GitHub update checks are on demand. Optional Discord alerts use a webhook protected by Windows for the current user. Multi Codex sends event summaries using profile numbers. No webhook is configured by default.

## Build and test

Use PowerShell 7 on Windows x64, .NET SDK 8, and Node.js 24 with npm.

```powershell
./build.ps1
```

The build installs locked dependencies without package install scripts, tests the engine in a separate directory, publishes a self-contained Windows host and creates a ZIP in **build**. The web interface, Geist and Phosphor icons are embedded in the desktop assembly. Runtime and asset notices ship with the package.

To test local reset times, run `./Tests/reset-clock.ps1 -AssemblyPath` followed by the path to the built **Multi Codex.dll** in PowerShell 7. The test leaves Windows settings unchanged.

To run the optional interface checks, use a local Edge installation or set BROWSER_EXE to a Chromium executable. These tests use fictional data on loopback and leave the installed manager alone.

~~~powershell
npm install --prefix Tests --ignore-scripts --no-save --no-package-lock playwright-core@1.66.1
node Tests/interface.cjs
$env:DPI = '1.5'
node Tests/interface.cjs
~~~

The app embeds [Geist](https://github.com/vercel/geist-font) and [Phosphor](https://github.com/phosphor-icons/core). Their licenses are in **Media** and in the release notices.

Multi Codex is independent software and is not affiliated with OpenAI.
