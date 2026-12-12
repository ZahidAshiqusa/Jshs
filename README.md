# Dani MD

Multi-device WhatsApp automation bot with a clean web pairing panel.

- **Bot Name:** Dani MD
- **Developer:** Dani Joiya
- **Contact:** `+923291001302`
- **Default Media Caption:** `Powered By Dani Joiya`
- **Session ID Prefix:** `Dani~`

---

## Features

- **Web Pairing Panel:** Simple pairing interface — enter your WhatsApp mobile number with country code and click **Pair Bot** to receive the pairing code (`DAN1K1NG`, or a single-letter similar fallback if rejected).
- **Session Management:** All generated and restored Session IDs begin with `Dani~`.
- **Automatic Media & File Captioning:** Every document, image, and video dispatched by the bot automatically includes `Powered By Dani Joiya`.
- **Live Plugin System:** Supports dynamic command loading, group moderation, media downloaders, status tools, and AI utilities.
- **Persistent Session Storage:** Supports local disk storage as well as optional PostgreSQL/Supabase, MongoDB, MySQL, and Redis session sync.

---

## Quick Start

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000` in your browser, enter your mobile number (e.g. `923291001302`), and click **Pair Bot**.

---

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `BOT_NAME` | Display name of the bot | `Dani MD` |
| `BOT_OWNER` | Developer / Owner display name | `Dani Joiya` |
| `OWNER_NUMBER` | Owner WhatsApp number (digits with country code) | `923291001302` |
| `BOT_CAPTION` | Default caption attached to files and media | `Powered By Dani Joiya` |
| `PREFIX` | Command prefix | `.` |
| `TIMEZONE` | Bot timezone | `Asia/Karachi` |
| `COMMAND_MODE` | `public` or `private` | `public` |
| `SESSION_ID` | Optional `Dani~...` session ID for headless startup | *(empty)* |
| `CRON_ENABLED` | Enable built-in background keep-alive & bot revival cron | `true` |
| `CRON_INTERVAL_MINUTES` | Minutes between internal keep-alive & revival runs (1–60) | `4` |
| `CRON_URL` | Full public keep-alive URL (e.g. `https://yoursite.com/cron`) | *(auto-detected)* |
| `CRON_SECRET` | Optional secret token required to trigger `/cron` or `/api/cron` | *(empty)* |

---

## 24/7 Cron Integration (Keep Bots Always Working)

1. Deploy the app and set `APP_URL` (or `CRON_URL=https://your-domain.com/cron`) and an optional `CRON_SECRET` in your hosting **Environment Variables**.
2. Create a free cron job on **cron-job.org** (or UptimeRobot) pointing to `https://your-domain.com/cron` (or `https://your-domain.com/cron?secret=YOUR_CRON_SECRET`) running every **3–5 minutes**.
3. Each cron hit wakes the web server, revives any disconnected WhatsApp sessions, refreshes `Always Online` presence, and syncs channel reactions.

---

## Credits

- **Developer:** Dani Joiya (`+923291001302`)
- **Powered By:** Dani Joiya
