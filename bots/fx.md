# ZmbFxBot

- **Telegram:** https://t.me/ZmbFxBot
- **Bot key in the platform:** `fx` (kind `currency`, language Arabic)
- **What it does:** Currency rates: send an amount and a currency pair and get the converted value from a live rates source.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
