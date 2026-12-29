# Multi Codex engine

The desktop app owns a local set of authorized workspaces. A dedicated process handles new Codex requests even when the window is closed. Removing the router startup entry through **Direct mode** and restarting Codex returns traffic to the desktop account.

## Account lifecycle

- **Sign in** opens the [official Codex authentication flow](https://developers.openai.com/codex/auth/) through the Microsoft Store desktop client. The client receives a separate temporary home. Multi Codex checks the returned workspace and verifies a usage reading before committing a grant. The pending home is removed on completion or cancellation.
- **Storage** uses a random local reference per sign-in. The host applies Windows DPAPI in current-user mode with the workspace reference as additional entropy. Account labels, thresholds, usage readings, window state and local recovery copies are private files. Only display data goes to the WebView. Windows account protection cannot isolate a user from other software already running as that same user.
- **Renewal** uses the refresh grant with its original public client ID. A per-workspace lock prevents concurrent renewals. A late response cannot replace a newer sign-in or recreate a removed profile. Repeated sign-in with the same user and workspace preserves the existing order.

- **Remove** deletes the local sign-in and rule. It does not revoke access at OpenAI. Historical readings, reports and recovery copies can remain on disk. Use the account provider to revoke a session if needed.

## Selecting a workspace

1. Load the latest readings and request fresh ones when necessary. Keep five-hour and weekly observation times separate. Never infer a reset from a clock alone.
2. Reject stale, failed, disabled, cooling-down and at-threshold entries. Equality triggers the limit. A manual pin may select a workspace excluded from Auto. A blocked pin stays pinned and fails closed.
3. Auto honors temporary priority, a previously confirmed healthy fallback and recovery after exhaustion. Ordered mode resolves ties by saved position. Adaptive mode retains the last eligible workspace among equivalent choices.
4. Confirm the selected reference after obtaining a valid grant. User edits and policy reconciliation share a cross-process lock. A new request uses the latest eligible selection.
5. Record the accepted request and update allowance windows from response headers, SSE updates or WebSocket events. The client can retry a rejected continuation using its full input. No prompts or completions are written to the status file.

## Large image requests

HTTP uploads can include up to 512 MiB per request, including encoded attachments and chat history. The router holds the original chunks in memory for safe retries, with a 768 MiB shared HTTP buffer budget. It releases them when response headers arrive. Each client WebSocket message can carry up to 256 MiB. A larger message can still use HTTP if the client falls back to it.

The upstream service has independent limits. Multi Codex forwards upstream errors as received. For a local 413, reduce the combined image size or start a fresh chat if the history contains many images.

## Connection and recovery

The installer keeps the standard OpenAI provider and sets the desktop HTTP and realtime base URLs to a loopback listener. Only an exact managed configuration block can be changed automatically. Startup is registered in the current Windows user's Run key. The router answers a private health challenge before Multi Codex changes the desktop configuration. Another listener on the expected port fails that check.

Use **Repair** if the listener stopped. Multi Codex checks the startup entry and restarts its own engine on the saved port. It leaves unrelated processes alone. Engine upgrades wait for HTTP requests and WebSockets to close. If Connection shows a pending update, finish active work and quit Codex fully. Keep Multi Codex open until the notice clears.

A connection is accepted only on the expected loopback host with the matching desktop bearer. The router rejects foreign browser origins, arbitrary targets, proxy tunneling and redirects. Only supported paths and selected headers reach the fixed Codex service. In-flight requests and responses can include sensitive content. Use only workspaces permitted to receive that content.

## Scope and checks

This Windows app supports Codex desktop request routing, HTTP streaming, WebSocket responses, ChatGPT browser sign-in, usage checks, automatic recovery and workspace controls. It does not replace the Codex desktop app or promise compatibility with unrelated CLI plug-ins. The official desktop client and service can change their authentication or transport contracts. Account and workspace policies still apply.

Run these commands in PowerShell 7 from the project root with Node.js 24.

~~~powershell
npm.cmd ci --prefix App --ignore-scripts --no-fund --no-audit
node --test "Tests/*.test.cjs"
~~~

The test suite uses disposable directories, synthetic identities, test-only loopback servers and an in-memory startup substitute. It covers concurrent renewal, wrong-account protection, pinning, threshold boundaries, missing readings, ordered failover, reset behavior, split streams, WebSocket continuation, desktop configuration preservation and recovery. The Windows release build also checks the packaged reset clock.

## Interface tests

To test local reset times, run `./Tests/reset-clock.ps1 -AssemblyPath` followed by the path to the built **Multi Codex.dll** in PowerShell 7. The test leaves Windows settings unchanged.

To run the optional interface checks, use a local Edge installation or set BROWSER_EXE to a Chromium executable. These tests use fictional data on loopback and leave the installed application alone.

~~~powershell
npm install --prefix Tests --ignore-scripts --no-save --no-package-lock playwright-core@1.66.1
node Tests/interface.cjs
$env:DPI = '1.5'
node Tests/interface.cjs
~~~

The app uses [ws](https://github.com/websockets/ws) for WebSocket framing. It embeds [Public Sans](https://github.com/uswds/public-sans), [Manrope](https://github.com/sharanda/manrope) and [Lucide](https://github.com/lucide-icons/lucide). Their licenses are in **Media** and in the release notices.
