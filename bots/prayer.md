# ZmbPrayerBot

- **Telegram:** https://t.me/ZmbPrayerBot
- **Bot key in the platform:** `prayer` (kind `prayer`, language Arabic)
- **What it does:** Prayer times for a city you pick, plus /remind for the next prayer.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
