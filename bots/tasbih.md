# ZmbTasbihBot

- **Telegram:** https://t.me/ZmbTasbihBot
- **Bot key in the platform:** `tasbih` (kind `tasbih`, language Arabic, English, Spanish, French, Hindi, Chinese)
- **What it does:** A tasbih (dhikr) counter with a running count and reset. Six languages, chosen on first /start or with /lang.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
