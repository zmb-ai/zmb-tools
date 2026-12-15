# ZmbAzkarBot

- **Telegram:** https://t.me/ZmbAzkarBot
- **Bot key in the platform:** `az-ar` (kind `azkar`, language Arabic)
- **What it does:** Adhkar (remembrances) with their sources: pick a category, read one item at a time, move to the next. Text stays Arabic; a short note in other languages explains that.

Every bot in this repository runs on the same Worker (`worker/platform.js`). A bot is a row in the `bots` table plus its own Worker environment variables, so adding one does not change the code. See the root [README](../README.md) for setup.
