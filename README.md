# Kalshi Agent

A prediction market trading agent for [Kalshi](https://kalshi.com), accessible via iMessage through [Photon Spectrum](https://photon.codes/spectrum) and powered by Claude (Anthropic).

![Demo Screenshot](public/images/kalshi-demo.png)

## What it does

- **Trade via text** — buy, sell, and cancel orders on Kalshi through iMessage
- **Search and analyze markets** — browse trending markets, check prices, volume, and orderbook depth
- **Portfolio tracking** — check balance, positions, and P&L with a text
- **Multi-user onboarding** — each user connects their own Kalshi account through a magic link
- **Native messaging** — replies, tapbacks, effects, typing indicators, read state, group names, and attachments through Photon

## Architecture

```text
User ──iMessage/SMS/RCS──▶ Photon Spectrum ──stream──▶ kalshi-agent ──▶ Claude
                                                        │                │
                                                        │   ◀── tools ◀──┘
                                                        │   (markets,
                                                        │    trading,
                                                        │    web search)
                                                        │                │
                                                        ▼                ▼
User ◀──────────── Photon Spectrum ◀──── response     Kalshi API
```

The Express server remains responsible for health checks, static assets, and Kalshi credential onboarding. Spectrum owns messaging transport and reconnect behavior.

## Quick start

### Prerequisites

- Node.js 20+
- A Photon Spectrum project with an iMessage line
- A Kalshi account with API access
- An Anthropic API key
- ngrok or another public URL for local onboarding and temporary attachment delivery

### Setup

```bash
git clone https://github.com/linq-team/kalshi-agent.git
cd kalshi-agent
npm install
cp .env.example .env
```

Fill in these required values:

- `ANTHROPIC_API_KEY`
- `PHOTON_PROJECT_ID`
- `PHOTON_PROJECT_SECRET`
- `PHOTON_AGENT_BOT_NUMBERS`
- `BASE_URL`
- `CREDENTIAL_ENCRYPTION_KEY`

Generate the encryption key with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Run

```bash
npm run dev
```

For local onboarding and image analysis, expose the Express server and set `BASE_URL` to the public URL:

```bash
ngrok http 3000
```

No messaging webhook needs to be configured. The process connects to Photon Spectrum using the project credentials and consumes the message stream directly.

## Environment variables

| Variable | Required | Description |
|---|---:|---|
| `ANTHROPIC_API_KEY` | Yes | Claude API key |
| `PHOTON_PROJECT_ID` | Yes | Photon Spectrum project ID |
| `PHOTON_PROJECT_SECRET` | Yes | Photon Spectrum project secret |
| `PHOTON_AGENT_BOT_NUMBERS` | Yes | Allowed receiving line or lines, comma-separated |
| `BASE_URL` | Yes | Public URL for magic links and short-lived media delivery |
| `CREDENTIAL_ENCRYPTION_KEY` | Yes | 64 hex characters used to encrypt Kalshi credentials |
| `PHOTON_MEDIA_BASE_URL` | No | Separate public origin for temporary media URLs |
| `KALSHI_API_KEY_ID` | No | Default Kalshi API key ID for public market data |
| `KALSHI_PRIVATE_KEY_PATH` | No | Path to the default private key PEM |
| `PORT` | No | Express port, default `3000` |
| `NODE_ENV` | No | Use `production` to enable HTTPS enforcement |
| `ALLOWED_SENDERS` | No | Development allowlist, comma-separated |
| `IGNORED_SENDERS` | No | Sender blocklist, comma-separated |

## How it works

1. Photon Spectrum delivers an incoming message to the application stream.
2. The agent filters the receiving line and sender, deduplicates the event, marks it read, and starts typing.
3. Images and audio are read through Spectrum. Images are exposed through short-lived tokenized URLs for Claude vision.
4. A new user receives a magic link to connect a Kalshi API key and private key.
5. Claude can search markets, inspect prices, place trades, and read the user's portfolio through Kalshi tools.
6. The response is sent back into the originating Spectrum space and line with optional replies, reactions, effects, or a group rename.
7. Typing is cleared automatically after success, early return, or failure.

### Application state

The application does not use a remote database:

- **Kalshi credentials** are encrypted with AES-256-GCM and kept in process memory. They are lost when the process restarts.
- **Conversation history** is kept in memory per Photon space with a one-hour TTL.
- **User profiles** are kept in memory by sender handle.
- **Temporary media** is stored in memory for ten minutes behind unguessable URLs.
- **Messaging transport** is provided by Photon Spectrum.

A restart therefore requires users to reconnect their Kalshi credentials, matching the original application's local-first storage behavior.

## Project structure

```text
src/
├── index.ts              # Express server and main agent flow
├── auth/                 # Magic-link onboarding and credential encryption
├── claude/
│   └── client.ts         # Claude API, system prompt, and Kalshi tools
├── kalshi/               # Kalshi REST API client and signing
├── photon/
│   ├── client.ts         # Spectrum connection, routing, media, reactions, effects
│   └── client.test.ts    # Provider mapping tests
├── state/
│   └── conversation.ts   # In-memory history and user profiles
└── utils/
    └── redact.ts         # Phone-number redaction for logs
```

## Commands

| Command | Description |
|---|---|
| `/clear` | Reset conversation history |
| `/forget me` | Erase everything Kai knows about you |
| `/help` | Show available commands |
| `/portfolio` | Quick portfolio check |
| `/markets` | Trending and active markets |

## Verification

```bash
npm ci
npm test
npm run build
npm ls spectrum-ts --depth=0
```

Live provider verification should cover iMessage text, media, replies, all mapped effects, standard and custom reactions, read state, typing cleanup, contact sharing, group rename, receiving-line routing, SMS, and RCS.

## Deployment

### Docker

```bash
docker build -t kalshi-agent .
docker run -p 3000:3000 --env-file .env kalshi-agent
```

### Railway or Fly.io

Set all required environment variables and deploy. Set `BASE_URL` to the public deployment URL. The included `Dockerfile` and `Procfile` start the compiled application.

## Built with

- Photon Spectrum — iMessage, SMS, and RCS transport
- Claude by Anthropic — reasoning and tool use
- Kalshi API — prediction-market data and trading

## License

MIT
