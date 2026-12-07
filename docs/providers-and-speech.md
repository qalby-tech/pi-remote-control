# Providers and speech to text

## Providers

Settings → Providers lists every provider pi knows: built-in ones, those in pi's `models.json`, and those registered by pi packages. The list comes from pi through the `providers` extension in `pi-remote-tools` (`ctx.modelRegistry`), so a provider added by a new pi package shows up without any change here.

Signing in runs pi's own login flow in a background pi process. The app shows its steps: a sign-in link, a device code, a field for an API key or for the address the browser stopped on. Credentials are stored by pi in `~/.pi/agent/auth.json`, the same as with `/login`, so pi in a terminal sees them too. Chats pick up new credentials on their next reply.

About account sign-in (OAuth) from a phone: some providers finish by redirecting the browser to `http://127.0.0.1:<port>/callback` on the computer running pi. The desktop and Android apps send that address to the server automatically. In a plain browser the page will not load; paste its address into the prompt and pi finishes the sign-in.

**Your own endpoint.** "Add an OpenAI-compatible endpoint" writes a provider into pi's `models.json` (base URL, optional key, models). Leave the models empty to ask the endpoint's `/models`.

## Speech to text

Speech to text lives in the [`pi-transcribe`](../packages/pi-transcribe) pi package. It gives the agent a `transcribe` tool, shows the engine in pi's status line, and the app's microphone button uses the same settings. Settings → Speech edits `~/.pi/agent/transcribe.json`:

```json
{ "name": "Whisper", "endpoint": "http://127.0.0.1:8091/v1/audio/transcriptions", "language": "en" }
```

or a provider you signed in to:

```json
{ "provider": "groq", "model": "whisper-large-v3-turbo" }
```

Any server that implements OpenAI's `/v1/audio/transcriptions` works: whisper.cpp's server, faster-whisper-server, speaches, or the two examples in `examples/` (GigaAM for Russian, Whisper large-v3-turbo).
