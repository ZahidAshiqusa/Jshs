# ZAID MD

Multi-device WhatsApp automation bot with a clean web pairing panel.

- **Bot Name:** ZAID MD
- **Developer:** ZAID LTD.
- **Contact:** `+923299931199`
- **Default Media Caption:** `Powered By ZAID LTD.`
- **Session ID Prefix:** `ZAID~`

---

## Features

- **Web Pairing Panel:** Simple pairing interface — enter your WhatsApp mobile number with country code and click **Pair Bot** to receive the pairing code (`ZA1DK1NG`, or a single-letter similar fallback if rejected).
- **Session Management:** All generated and restored Session IDs begin with `ZAID~`.
- **Automatic Media & File Captioning:** Every document, image, and video dispatched by the bot automatically includes `Powered By ZAID LTD.`.
- **Live Plugin System:** Supports dynamic command loading, group moderation, media downloaders, status tools, and AI utilities.
- **Persistent Session Storage:** Supports local disk storage as well as optional PostgreSQL/Supabase, MongoDB, MySQL, and Redis session sync.

---

## Quick Start

```bash
npm install
cp .env.example .env.zeb
npm run dev
```

Open `http://localhost:3000` in your browser, enter your mobile number (e.g. `923299931199`), and click **Pair Bot**.

---

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| `BOT_NAME` | Display name of the bot | `ZAID MD` |
| `BOT_OWNER` | Developer / Owner display name | `ZAID LTD.` |
| `OWNER_NUMBER` | Owner WhatsApp number (digits with country code) | `923299931199` |
| `BOT_CAPTION` | Default caption attached to files and media | `Powered By ZAID LTD.` |
| `PREFIX` | Command prefix | `.` |
| `TIMEZONE` | Bot timezone | `Asia/Karachi` |
| `COMMAND_MODE` | `public` or `private` | `public` |
| `SESSION_ID` | Optional `ZAID~...` session ID for headless startup | *(empty)* |
| `DATABASE_URL` | PostgreSQL / Supabase connection URI | *(empty)* |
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

- **Developer:** ZAID LTD. (`+923299931199`)
- **Powered By:** ZAID LTD.
