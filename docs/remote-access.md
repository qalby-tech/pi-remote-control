# Remote access

The server listens on `http://<computer>:8790`. To use it from your phone, give it an **HTTPS** address. Pick one:

| Option | Good for | Public on the internet |
|---|---|---|
| [Tailscale](#tailscale) | Your own devices only | No |
| [Cloudflare Tunnel](#cloudflare-tunnel) | A fixed address from anywhere, no open ports | Yes (behind the password) |
| [Reverse proxy](#reverse-proxy-caddy) | A server with a domain and open ports 80/443 | Yes (behind the password) |

Keep the password on in every case: whoever signs in can run commands on the computer through pi.

## Tailscale

Install [Tailscale](https://tailscale.com) on the computer and on your phone, then on the computer:

```sh
tailscale serve --bg 8790
```

It prints an address like `https://my-pc.tail1234.ts.net`. Open it on the phone (Tailscale on) or enter it in the app.

## Cloudflare Tunnel

With a domain on Cloudflare:

```sh
cloudflared tunnel login
cloudflared tunnel create pi-remote
cloudflared tunnel route dns pi-remote pi.example.com
cloudflared tunnel run --url http://localhost:8790 pi-remote
```

To try it without a domain: `cloudflared tunnel --url http://localhost:8790` prints a temporary `trycloudflare.com` address.

## Reverse proxy (Caddy)

```
pi.example.com {
    reverse_proxy localhost:8790
}
```

Caddy gets the certificate by itself. nginx works too: live updates come over server-sent events at `/api/events`, so turn off response buffering there (`proxy_buffering off;`) and allow long reads (`proxy_read_timeout 1h;`).

## Check

Open the address on your phone, sign in, and send "hi". In the app: Settings → This device shows the server you are connected to and lets you switch to another one.
