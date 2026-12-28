# Privacy and safety

## Verify a download

Use [Multi Codex releases](https://github.com/w-rakeeb/Multi-Codex/releases). Download the ZIP and its SHA-256 file into the same folder. Open PowerShell there and substitute the release number you downloaded.

```powershell
$version = '5.1.0'
$zip = "Multi-Codex-$version-win-x64.zip"
$expected = ((Get-Content -LiteralPath "Multi-Codex-$version-SHA256.txt" -Raw).Trim() -split '\s+')[0]
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $expected) {
    throw "Checksum mismatch. Do not run the download."
}
```

This checks for a mismatch with the published bytes. The executable is unsigned. A checksum from the same source cannot independently verify publisher identity.

## What stays on this PC

- **Data/Profiles** stores session grants protected with Windows Data Protection for the current user. Other programs running as that user may still be able to use the same protection APIs. Use a private Windows account and a private installation folder.
- **Data/Profiles/Recovery** contains desktop configuration backups. These may include sensitive configuration values. Never upload this directory.
- **Data/GUI**, **Data/Reports** and **Data/Browser** contain preferences, workspace information, usage history and local WebView state. Keep all of **Data** out of public folders, cloud shares, bug reports and version control.
- **Data/Logs** holds diagnostic events. The app limits each daily log to approximately 512 KiB and removes expired daily logs on logging days, keeping the current UTC day and the previous six. Disabling logging stops new entries. Existing files remain until removed or rotated.

## Network access and account boundaries

Multi Codex opens the official Codex browser sign-in flow and contacts the Codex service for requests and usage. Its router listens on IPv4 loopback. The router checks the desktop authorization and forwards supported requests to the selected workspace. Requests can contain prompts, project information and earlier conversation context.

**Use only authorized workspaces permitted to receive the same context.** Disable Auto or use separate environments where organizations have different data policies. Review workspace permissions and account terms. The app cannot guarantee service availability, scheduled task completion or compatibility with future desktop updates.

Update checks contact GitHub when requested. Optional Discord notifications send event summaries to your configured webhook. Keep the webhook URL private.

## Disconnect and recover

Finish active requests. Choose **Settings → Connection → Direct mode** and reopen Codex before moving or deleting the app. If the desktop configuration has changed externally, compare it with the private backup before editing anything. Removing a workspace deletes its saved sign-in from Multi Codex. Revoke access separately with your account provider if needed.

## Reporting problems

Use **Copy diagnostics** for a minimal status summary. Review it before sending. Never post credentials, authorization links, webhook URLs, raw desktop configuration, or full session logs. For sensitive problems, use GitHub's private vulnerability reporting option if available. Otherwise contact [the maintainer](https://github.com/w-rakeeb) to arrange a private report.
