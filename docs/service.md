# Running as a service

The server is one Node process: `node web/server.mjs`. It must run as the same user account as pi, because it starts pi and reads `~/.pi`.

The installer can set this up for you: `install.sh --service` (systemd user service on Linux, launchd agent on macOS) or `$env:PI_REMOTE_SERVICE = 1` before `install.ps1` (a scheduled task that starts at sign-in). The sections below do the same by hand.

## Linux (systemd, user service)

```ini
# ~/.config/systemd/user/pi-remote.service
[Unit]
Description=pi remote control
After=network-online.target

[Service]
WorkingDirectory=%h/pi-remote-control/web
ExecStart=/usr/bin/node server.mjs
Restart=on-failure

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now pi-remote
loginctl enable-linger $USER   # keep it running after you log out
```

## Windows

`scripts/windows/install-tasks.ps1` registers a scheduled task that starts the server at boot without anyone signed in. Run it from an elevated PowerShell. Tools that need the screen (the Windows desktop MCP server) start in your signed-in session instead.

`scripts/windows/restart-when-idle.ps1` restarts the server once no chat is working, for updates.

## Updating

Run the installer again (or pull and rebuild the interface with `cd web/app && npm run build`), then restart the server. Running chats are restarted with the same session, so nothing is lost; restart when no chat is working to avoid cutting a reply short.
