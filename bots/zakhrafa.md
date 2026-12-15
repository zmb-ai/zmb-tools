# ZakhrafaArBot

- **Telegram:** https://t.me/ZakhrafaArBot
- **Bot key in the platform:** `zakhrafa` (kind `zakhrafa`, language Arabic)
- **What it does:** Turns Arabic text into 17 decorative (zakhrafa) styles, including combining-mark styles, and copies back the styled text.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
