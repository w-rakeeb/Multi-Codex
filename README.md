# Multi Codex

Track five-hour and weekly Codex usage on Windows. Pin a workspace, choose the next one or let Multi Codex switch automatically.

Version 5 includes its own account manager and local router.

[Download the Windows x64 ZIP](https://github.com/w-rakeeb/Multi-Codex/releases/latest) · [Report a problem](https://github.com/w-rakeeb/Multi-Codex/issues)

![Multi Codex in Presence with a six-hour allowance chart and five workspaces](Media/Workspaces.png)

The screenshots use fictional profiles and illustrative readings. The installed app reads local workspace data.

## Start here

1. Install and sign in to the official Codex desktop app from the Microsoft Store. This release supports Windows 10 and 11 x64 with file-based Codex sign-in. The desktop session must remain signed in.
2. Extract the entire [latest ZIP](https://github.com/w-rakeeb/Multi-Codex/releases/latest) to a stable, private, writable location. Run **Multi Codex.exe**. The ZIP contains .NET and Node.js. The app also needs [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Choose **Sign in**. Multi Codex starts the installed Codex client in a temporary profile. Finish authorization in your browser and select the workspace there. **Cancel sign-in** closes the pending flow. Use **+** to add another sign-in.
4. Review the order, Auto switches and threshold. When you are ready, open **Settings → Connection → Reconnect**. Quit and reopen Codex to load the new address. **Connection** shows accepted requests and open connections since the local router started.
5. Select a workspace name to rename it, sign in again or remove it from this PC. Reauthentication must match both the user and workspace. Removing a saved sign-in leaves your OpenAI account, desktop login and any original import source intact.

Only use accounts you are authorized to access. Make sure each included workspace is allowed to receive the content you send. A new request can include prior context. Pin a workspace or use direct mode when content must stay with one account.

### Updating or importing previous versions

- **4.4.0 and earlier** may reject GitHub’s redirect after the repository rename. Download the new ZIP once using the link above. Future updates are listed under **Settings → Updates → Check for updates**. Downloads open in your browser. Windows releases are unsigned.
- Finish active work, close Codex, exit the previous tray app and back up **Data**. Replace the application files, including the whole **App** subfolder. Keep your private **Data** and your installation path. If you used Codex Multi or Relay, point shortcuts to **Multi Codex.exe**.
- If version 5 detects a previous installation it opens in read-only mode. Open **Settings → Connection → Import profiles**. On a fresh installation, **Import profiles** lets you choose a previous folder containing Profiles and Reports. Import only from your own trusted local folder. The importer will not overwrite a local workspace list.
- Check the imported names, order, exclusions and threshold before choosing **Reconnect**. Multi Codex uses the previous reading when it can match the full list. Otherwise it imports the sign-ins with fresh workspace references and default order. A confirmed connection retires the recognized older startup launcher and starts the built-in router. Restart Codex to finish.
- Keep the previous manager closed. Its original files remain private and may contain unencrypted sessions. Renewing a sign-in in two managers can invalidate it. Reauthorize in Multi Codex if the session expires.

### Returning to direct mode

Select **Settings → Connection → Use direct mode** before moving or uninstalling a bound copy. Quit and reopen Codex. This removes the Multi Codex provider block and router startup entry. Existing connections can finish. Other lines in the Codex configuration stay in place. If another tool changes the provider settings, Multi Codex stops before replacing them. Review your local backup under **Data/Profiles/Recovery** before editing the configuration yourself.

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

Use **Settings → Appearance → Custom hex** for a six-digit hex value. The window and title bar follow this color. **Use theme color** clears it.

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
| **Switch at** | Choose **Default** to change the shared 5% threshold or select a row’s percentage for a 1–99% override. **Use default** clears that override. Overrides follow the saved login through reordering and renaming and apply to both windows. The router can move on as soon as either window reaches that value. |

The router makes a decision on each **new request**. It cannot transfer an in-flight request, replay interrupted work or change the account shown by the desktop login. **Last used** comes from the router. **Next request** shows a requested priority before the router confirms use. Health checks, cooldowns and available usage still apply. Only workspaces with fresh allowance above the threshold can be selected.

### Order and recovery

- Drag a row by its handle, click the number for a move menu, or focus the handle and press **Alt + ↑ / ↓**. **Settings → Routing** also provides move buttons and per-account controls.
- **In order** starts with the first eligible account. Moving a row selects this mode. If Auto has moved down the list, a reset on an earlier account leaves the healthy fallback in use. The router respects the position of every workspace.
- **Adaptive** gives included accounts equal priority and keeps the saved positions for later. **Business first** and **Restore sign-in order** are available in the same menu.
- **Use now** ends at the next threshold or allowance reset. Choosing another account, excluding the selection or pinning a workspace also clears it.
- **Prefer newly reset accounts** waits until all included accounts reach their limits. It gives priority to a recovered account after a fresh check confirms capacity. It leaves a healthy pool alone.

![Routing settings with an ordered list and per-account switches](Media/Routing.png)

## Live usage and background operation

The small mark in each allowance bar shows the switching threshold for that workspace. Each applicable allowance must be above its threshold to qualify for Auto.

- **Live** watches local router and usage changes about once a second. **Settings → General → Refresh interval** controls separate checks of every workspace, including idle accounts. The countdown beside Refresh shows when the next check is due. Manual refresh and local live updates work independently.
- Click a workspace name or expand the chart to inspect exact reset times and 1, 6 or 24 hours of usage. Both series use the time each reading was observed. A solid line tracks the five-hour allowance. A dashed line tracks the weekly allowance. Gaps indicate missing data. Hover or focus the chart and press the arrow keys to inspect readings.
- **Activity** groups changes by day. **Reports** shows the last 24 hours of observed usage in percentage points. Select a workspace name to see its history. Time to threshold uses up to an hour of recent activity and needs at least five minutes of readings. Gaps in monitoring can hide changes.
- The local router runs independently and checks stale readings when a new request arrives. It can apply the threshold, order, reset preference and pins with the window closed. **Keep Multi Codex open or in the tray** for timed background checks, live charts, overnight recovery, alerts and reporting. To quit, right-click the tray icon and choose **Exit Multi Codex**.
- **Settings → Overnight** can keep Windows awake from 10 PM to 8 AM local time. With automatic refresh and control enabled, the app watches for a stopped router and writes a local morning report. Keep Codex open for local scheduled work. Scheduling and linked services may still depend on the signed-in account.
- **Ctrl + ,** opens settings. **F5** refreshes the workspaces. **Escape** closes menus or dialogs and returns to Overview from a secondary page. Windows reduced-motion preferences take precedence.

## Local storage and network access

Multi Codex stores preferences, usage history, browser data and profiles in **Data** beside the executable. The window geometry is in **Data/GUI/window.json**. Windows Data Protection protects each saved session for the current Windows user. Treat all of **Data** as private, including connection settings, backups and reports. Keep the application in a folder writable only by trusted users. Never share sign-in links, authentication files or webhook URLs.

The [official Codex app-server](https://developers.openai.com/codex/app-server/) handles browser authorization in an isolated Codex home. The Multi Codex engine handles account storage, renewal, readings, ordering, private loopback routing and desktop binding. The app requires no other workspace manager. It never writes the desktop sign-in file. The router compares the incoming bearer credential with the local desktop session, replaces it with the selected workspace credential for approved Codex routes, and sends requests only to the Codex service. It listens on IPv4 loopback and rejects browser-originated requests. Prompts and model output are streamed without a prompt log.

A rate limit can move a future request to a different eligible workspace. The router preserves running streams and never replays a partially delivered answer. If a previous response identifier belongs to another connection, Codex may need to send the full context again. Some features, including schedules and connected services, remain tied to the desktop login. See [Engine behavior and verification](ENGINE.md) for implementation details and limitations.

The app reads local scheduler metadata for status summaries. GitHub update checks are on demand. Optional Discord alerts use a webhook protected for this Windows user and send event summaries with profile numbers. No webhook is configured by default.

## Build and test

Use PowerShell 7 on Windows x64, .NET SDK 8, and Node.js 24 with npm.

```powershell
./build.ps1
```

The build installs the pinned WebSocket transport without package scripts, runs isolated engine tests, checks the bundled Node runtime and publishes a self-contained Windows host and ZIP in **build**. The web interface, Public Sans, Manrope and Lucide icons are embedded in the desktop assembly. Runtime and asset notices ship with the package.

To test local reset times, run `./Tests/reset-clock.ps1 -AssemblyPath` followed by the path to the built **Multi Codex.dll** in PowerShell 7. The test leaves Windows settings unchanged.

To run the optional interface checks, use a local Edge installation or set BROWSER_EXE to a Chromium executable. These tests use fictional data on loopback and leave the installed manager alone.

~~~powershell
npm install --prefix Tests --ignore-scripts --no-save --no-package-lock playwright-core@1.66.1
node Tests/interface.cjs
$env:DPI = '1.5'
node Tests/interface.cjs
~~~

The app uses [ws](https://github.com/websockets/ws) for WebSocket framing. It embeds [Public Sans](https://github.com/uswds/public-sans), [Manrope](https://github.com/sharanda/manrope) and [Lucide](https://github.com/lucide-icons/lucide). Their licenses are in **Media** and in the release notices.

Multi Codex is independent software and is not affiliated with OpenAI.
