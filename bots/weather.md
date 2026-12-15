# ZmbWeatherBot

- **Telegram:** https://t.me/ZmbWeatherBot
- **Bot key in the platform:** `weather` (kind `weather`, language Arabic)
- **What it does:** Current weather and a short forecast for a city.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
