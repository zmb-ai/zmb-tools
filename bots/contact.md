# ZmbContactBot

- **Telegram:** https://t.me/ZmbContactBot
- **Bot key in the platform:** `contact` (kind `contact`, language Arabic)
- **What it does:** Sends a message from a visitor to the bot owner. Not part of the public promo list: its forwarding path is not verified end to end yet.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
