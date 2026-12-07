# pi-transcribe

Speech to text for [pi](https://pi.dev).

- A `transcribe` tool: the agent turns audio and video files (voice messages, recordings, meetings) into text.
- The engine in pi's status line, e.g. `🎙 Whisper`.
- [pi remote control](../../README.md) uses the same settings for its microphone button.

## Install

```sh
pi install npm:pi-transcribe      # or: pi install ./packages/pi-transcribe
```

## Configure

`~/.pi/agent/transcribe.json`. Any OpenAI-compatible `/v1/audio/transcriptions` endpoint:

```json
{ "name": "Whisper", "endpoint": "http://127.0.0.1:8091/v1/audio/transcriptions" }
```

Or a provider you already use in pi. The key comes from pi (`/login` or the provider's environment variable):

```json
{ "provider": "groq", "model": "whisper-large-v3-turbo" }
```

| Field | |
|---|---|
| `endpoint` | Full URL of a transcription endpoint |
| `provider` | `openai`, `groq`, `mistral`, `together`, `fireworks`, or any provider with `baseUrl` |
| `baseUrl` | OpenAI-compatible base URL for a provider not listed above |
| `apiKey` | Key for the endpoint, if it needs one and pi does not have it |
| `model` | Model id; providers have a default |
| `language` | ISO code (`en`, `ru`, …); empty to auto-detect |
| `name` | Shown in the status line |

Local servers that work: whisper.cpp's `server`, faster-whisper-server / speaches, and the GigaAM and Whisper examples in this repository.
