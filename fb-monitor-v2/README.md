# 🔍 Groups Watcher

![Version](https://img.shields.io/badge/version-2.0.0-blue.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)

Auto-scan your Facebook Groups and automatically forward keyword-matching posts to your Discord server via Webhook. Never miss an important post, sale, or discussion again!

## ✨ Features
*   **🔍 Auto-Scan Groups**: Monitors your selected Facebook groups automatically in the background using Mutation Observers.
*   **⚡ Smart Keyword Filter**: Advanced matching with Regex support, Whole-word matching, Exclude lists, and AND/OR/NOT logic.
*   **🤖 Discord Integration**: Forwards matched posts instantly to your Discord server via Webhook (with OAuth support).
*   **🔋 Battery Saver Mode**: Lightweight payload option that strips images for maximum performance.
*   **⏱️ Advanced Throttling**: Choose between Real-time, Batch mode (timer/count), or Cool-down mode to respect rate limits.
*   **🗂️ Auto-Group Discovery**: Automatically detects the Facebook groups you are a member of.
*   **💡 Smart Keyword Assistant**: Analyzes your forward history to suggest top keywords.

## 🛠️ Installation

1.  Clone or download this repository.
2.  Open your browser and navigate to `chrome://extensions` (or `edge://extensions`).
3.  Enable **Developer Mode** (usually a toggle in the top right).
4.  Click **Load Unpacked** and select the `src/` folder of this project.

## 🚀 Setup

1.  **Complete Onboarding**: When installed, a setup wizard will automatically open.
2.  **Connect Discord**: Click "Connect Discord" to authorize the app, or manually paste a Discord Webhook URL.
3.  **Discover Groups**: Click the "Scan" button while logged into Facebook to detect your groups.
4.  **Add Keywords**: Enter the keywords you want to monitor (e.g., `sale, wts, looking for`).

## 🏗️ Architecture

```mermaid
graph TD
  A[FB Group Page] -->|MutationObserver| B[content scripts]
  B -->|sendMessage| C[background worker]
  C -->|keyword match + dedup| D{Match?}
  D -->|Yes| E[batcher]
  E -->|rate-limited| F[Discord webhook]
  D -->|No| G[Discard]
```

## ⚙️ Configuration & Modes

### Throttle Modes
*   **Real-time**: Forwards posts the moment they are detected. Best for low-traffic groups.
*   **Batch**: Queues up posts and sends them all at once every X minutes or when the queue reaches N posts. Best for high-traffic keywords.
*   **Cool-down**: Enforces a minimum delay (Y seconds) between each message sent to Discord to prevent rate limits.

## 🐛 Troubleshooting

*   **Not scanning?** Ensure the extension is enabled and the "Scanning" toggle is ON in the dashboard.
*   **Rate Limits:** If you hit Discord's rate limits (429), the extension will automatically pause for 5 minutes and notify you. Consider using Batch or Cool-down mode.
*   **Facebook Changes:** Facebook frequently changes their website structure. If the extension stops finding posts, the selectors in `fb-scraper.js` may need an update.

## 🤝 Contributing
Contributions, issues, and feature requests are welcome! Feel free to check the issues page.

## 📝 License
This project is [MIT](LICENSE) licensed.
