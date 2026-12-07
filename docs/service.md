# Running as a service

The server is one Node process: `node web/server.mjs`. Run it however you run services; it needs the same user account pi uses, because it starts pi and reads `~/.pi`.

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

Pull, rebuild the interface (`cd web/app && npm run build`), and restart the server. Running chats are restarted with the same session, so nothing is lost; restart when no chat is working to avoid cutting a reply short.
