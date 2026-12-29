<div align="center">
  <a href="https://github.com/w-rakeeb/Multi-Codex/releases/latest"><img src="Media/Logo.png" width="88" height="88" alt="Multi Codex"></a>
  <h1>Multi Codex</h1>
  <p><strong>Codex account switching and live usage tracking for Windows</strong></p>
  <p>See which workspace is handling a request, follow both usage limits and choose when to switch.</p>
  <p>
    <a href="https://github.com/w-rakeeb/Multi-Codex/releases/latest"><strong>Download for Windows x64</strong></a> &nbsp; · &nbsp;
    <a href="#getting-started">Setup</a> &nbsp; · &nbsp;
    <a href="#workspace-controls">Controls</a> &nbsp; · &nbsp;
    <a href="SECURITY.md">Privacy &amp; safety</a> &nbsp; · &nbsp;
    <a href="https://github.com/w-rakeeb/Multi-Codex/issues">Issues</a>
  </p>
</div>

<picture>
  <source media="(max-width: 600px)" srcset="Media/Mini.png">
  <img src="Media/Workspaces.png" width="100%" alt="Multi Codex in Presence showing the workspace in use, allowance history, combined five-hour and weekly totals, and individual switching thresholds">
</picture>

Multi Codex is a portable Windows app for managing authorized Codex workspaces. It includes its own sign-in manager, local request router and usage monitor. The screenshots use fictional workspaces.

## Getting started

1. Install the official Codex desktop app, sign in and finish any active requests. Multi Codex uses the desktop client for browser authentication.
2. Download the ZIP and SHA-256 text file from the [latest stable release](https://github.com/w-rakeeb/Multi-Codex/releases/latest). [Verify the ZIP](SECURITY.md#verify-a-download) and extract the whole folder to a private, writable location. The portable build is unsigned. Windows x64 and the Microsoft Edge WebView2 Runtime are required.
3. Open **Multi Codex.exe** and choose **Add workspace**. Finish sign-in in the browser. Return to **Settings → Connection** to check the result. Repeat for each workspace you are authorized to use.
4. Choose **Connect**, fully quit Codex and reopen it. **Test connection** checks the local router and desktop settings. Send a request in Codex and watch the request count increase.

You can run the packaged app without installing a development toolchain. To upgrade, exit Multi Codex, back up your private **Data** folder and keep it beside the executable. Replace the program files in the same location. For a running router, let existing requests finish and fully quit Codex so the new engine can start. Use **Settings → Updates** for release checks.

## Workspace controls

<p align="center"><img src="Media/Routing.png" width="94%" alt="Routing settings with account order, per-account switches and a custom 50 percent threshold"></p>

| Control | What happens on the next request |
| --- | --- |
| **Use now** | Prioritizes a workspace and keeps automatic switching enabled. |
| **Pin** | Stays on the selected account and pauses Auto. **Unpin** resumes Auto. |
| **Switch at** | Sets a 1–99% remaining threshold for one workspace. **Use default** restores the shared setting, initially 5%. |
| **Auto** on a row | Includes or excludes that workspace from automatic selection. |
| **In order** | Uses your saved priority order. Drag rows or use the arrows in Routing. |
| **Adaptive** | Prefers the last eligible workspace among equally ranked choices. |
| **Prefer newly reset accounts** | Waits for a confirmed recovery when all included workspaces run out. A reset alone does not interrupt a healthy workspace. |

For example, set Studio Lab to **50%**. When its five-hour **or** weekly allowance reaches 50% remaining, Auto selects an eligible workspace for the next request. A higher-priority account can become eligible again after a reset or a threshold change.

Routing affects new requests. It does not move an in-flight response or change the account shown in the Codex desktop profile. Only combine workspaces that may receive the same conversation context.

## A smaller window for everyday use

<table>
<tr><td width="42%" valign="top">
<img src="Media/Mini.png" width="100%" alt="Mini mode with all five workspaces, combined usage and local reset times">
</td><td valign="top">

**Mini mode** keeps remaining percentages and local reset times in view. Drag the edges to resize it. The main and mini windows remember their sizes separately.

**Red warnings** mark each limit at or below its switching threshold. At zero, the label reads **Limit reached**.

**Always on top** works in either mode. Change taskbar and tray visibility independently in General. Open the app shortcut again to restore a hidden window.

**In use** means an accepted request is in progress. **Current · Idle** means the last workspace is still selected between requests. **Next request** shows a different selection before it starts work.

**Bar highlights** sweep across the filled part during a request. An eligible reserve at 100% pulses more slowly in Auto. Red warnings stay still. Turn off Motion or use Windows reduced motion to stop both effects.

**All accounts** adds percentage points within each window. Five reporting accounts contribute up to 500% per window. Plans can have different capacities. Missing readings are excluded and the reporting count is shown.

</td></tr></table>

## Presence and Paper

<p align="center"><img src="Media/Paper.png" width="100%" alt="The Paper light theme with allowance history and a five-account workspace list"></p>

Choose **Presence** for a dark workspace or **Paper** for a light one. Set a six-digit background hex code in **Settings → Appearance**. The title bar follows the background on supported Windows configurations. **Use theme color** clears the override.

<details><summary>Compare the themes and background controls</summary>

![Appearance editor with light and dark previews](Media/Appearance.png)

</details>

## Live readings and diagnostics

Multi Codex checks local activity about once a second while live updates are enabled. The service determines when new allowance readings arrive. Background checks refresh idle workspaces every 15 seconds by default. **Settings → Connection → Refresh now** requests an immediate update.

- **Activity and Reports** show changes over time. Reset timestamps use the Windows local clock.
- **Connection** shows accepted requests, open sockets, requests in progress and switches since the router started. **Copy diagnostics** copies status and counts without workspace names.
- **Local logs** record fixed event labels, timestamps and counters. You can turn them off. Review files before sharing.
- The local router can operate independently after you exit the window. Keep the app running for background checks, notifications and reports.

<details><summary>View the Connection screen</summary>

![Local router health and diagnostic controls](Media/Connection.png)

</details>

## Safety and recovery

**Keep the Data folder private.** Sessions are protected for your Windows user. Names, usage history and configuration backups are sensitive too. Review [storage, network access and recovery](SECURITY.md) before connecting workspaces.

Use **Repair** to check the local listener and its startup entry. To disconnect, finish your work, choose **Direct mode** in Connection and fully reopen Codex. The app preserves unrelated configuration and refuses to overwrite a conflicting provider.

## Development

See [how the engine works](ENGINE.md) for request handling, authentication and recovery. Build on Windows x64 with PowerShell 7, .NET SDK 8 and Node.js 24 with npm.

```powershell
./build.ps1
```

The build runs isolated engine tests, checks the Windows reset clock and packages the desktop application. See [interface test instructions](ENGINE.md#interface-tests) to run browser tests at multiple display scales.

---

Built by [Ra Kib](https://github.com/w-rakeeb). Multi Codex is an independent project unaffiliated with OpenAI. [Releases](https://github.com/w-rakeeb/Multi-Codex/releases) · [Report a problem](https://github.com/w-rakeeb/Multi-Codex/issues/new) · [Safety guide](SECURITY.md)
