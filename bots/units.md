# ZmbUnitsBot

- **Telegram:** https://t.me/ZmbUnitsBot
- **Bot key in the platform:** `units` (kind `units`, language Arabic)
- **What it does:** Unit conversion between metric and imperial (length, weight, temperature and more).

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
