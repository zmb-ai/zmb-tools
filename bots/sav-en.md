# ZmbSaverEnBot

- **Telegram:** https://t.me/ZmbSaverEnBot
- **Bot key in the platform:** `sav-en` (kind `saver`, language English)
- **What it does:** Same as the Arabic saver bot, in English: send a TikTok or X link, get the video as a file. The third-party downloader is disclosed in /start.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
