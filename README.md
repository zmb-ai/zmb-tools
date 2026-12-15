# ZMB Tools — free Telegram bots

Eleven Telegram bots that run on one Cloudflare Worker and one D1 database. No signup, no ads, no tracking beyond a per-bot usage counter.

**All bots in one place:** https://t.me/zmbtools

| Bot | What it does | Link |
| --- | --- | --- |
| ZmbSaverBot | Save a TikTok or X (Twitter) video as a file (Arabic) | https://t.me/ZmbSaverBot |
| ZmbSaverEnBot | Same saver, in English | https://t.me/ZmbSaverEnBot |
| ZmbAzkarBot | Adhkar with their sources | https://t.me/ZmbAzkarBot |
| ZmbFxBot | Currency rates | https://t.me/ZmbFxBot |
| ZmbPrayerBot | Prayer times, with /remind for the next prayer | https://t.me/ZmbPrayerBot |
| ZmbWeatherBot | Current weather for a city | https://t.me/ZmbWeatherBot |
| ZmbQrBot | Text or link to QR code image | https://t.me/ZmbQrBot |
| ZmbUnitsBot | Unit conversion | https://t.me/ZmbUnitsBot |
| ZmbTasbihBot | Tasbih counter in six languages | https://t.me/ZmbTasbihBot |
| ZakhrafaArBot | Arabic text in 17 decorative styles | https://t.me/ZakhrafaArBot |

Each bot has its own file in [`bots/`](bots/) with its Telegram link, the bot key used by the platform, and a short description.

## How it works

- `worker/platform.js` is the whole platform: Telegram webhook handling, the bot kinds, the Arabic/English/Spanish/French/Hindi/Chinese text layer, and the admin endpoints.
- Every bot is a row in the `bots` table (BotFather token, kind, language). Its webhook is `/hook/<bot key>`, so one deployment serves all of them.
- `users`, `counters`, `events`, `tasbih` and `zakhrafa` hold per-chat state and per-day numbers.
- `i18n/` holds the Spanish, French, Hindi and Chinese locale files; Arabic and English ship inline in the Worker.

## Run it

Requirements: a Cloudflare account, Node 18+, and a bot token from [@BotFather](https://t.me/BotFather).

```bash
# 1. database
wrangler d1 create zmb-bots
wrangler d1 execute zmb-bots --remote --file=schema.sql

# 2. config
cp wrangler.toml.example wrangler.toml   # put your D1 database id in it

# 3. secrets (never commit these)
wrangler secret put BOT_TOKEN            # fallback single-bot token
wrangler secret put SETUP_KEY            # protects the admin endpoints

# 4. deploy
wrangler deploy

# 5. register a bot and point Telegram at the Worker
curl "https://<your-worker>.workers.dev/admin/bot?key=$SETUP_KEY&bot=sav-ar&kind=saver&lang=ar&token=<botfather-token>"
```

`/admin/bot` stores the token in D1 and calls `setWebhook` for that bot. `/health` returns the version, the bot list and the user counts. `/stats` returns the per-bot numbers.

Optional: a cron trigger of `*/15 * * * *` runs the reminder pass and prunes events older than 30 days.

## Notes

- The saver bots hand a submitted link to a third-party downloader. They strip query parameters from the link first, and their `/start` message says that the link goes to an outside service.
- Bot tokens are read from environment variables and the `bots` table. Nothing in this repository contains a token, a key or an account id.

## License

MIT. See [LICENSE](LICENSE).
