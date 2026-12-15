# ZmbSaverBot

- **Telegram:** https://t.me/ZmbSaverBot
- **Bot key in the platform:** `sav-ar` (kind `saver`, language Arabic)
- **What it does:** Send a TikTok or X (Twitter) link and get the video back as a file. The bot removes query parameters from the link before it asks a third-party downloader for the file, and it says so in its /start message.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
