# Microbot Launcher

The desktop launcher for [Microbot](https://themicrobot.com), the open source Old School RuneScape client. It downloads the client, keeps it up to date and starts it with your account, profile, RAM and proxy settings.

![The Microbot Launcher](docs/images/launcher.jpg)

## Download

Get the installer for Windows, macOS or Linux from [themicrobot.com](https://themicrobot.com). The launcher updates itself when a new version is out.

## What it does

- **Play with a Jagex account.** *Login Jagex account* signs you in through Jagex so you can play your Jagex characters. Jagex has required a Jagex account to log in since 17 November 2026; the setup guide links to Jagex's steps for upgrading an older login.
- **Stable or Nightly.** Stable is the tested release and right for most players. Nightly is built every night from the newest Microbot code: you get fixes sooner, but it is tested less. On Stable, keep the newest version, because older ones stop working after game updates.
- **Custom client builds.** Press *Load custom client JAR…* under Version to add a client you built yourself. It is copied into `~/.microbot` (`%USERPROFILE%\.microbot` on Windows) and appears in the Version list as `<name> (custom)`. Use the bin button next to it to remove custom JARs you no longer need.
- **Profiles.** A profile holds your plugin settings, and each Jagex character remembers its own, so every account can keep its own setup. Sign in with a Microbot account to back your profiles up and use them on another PC.
- **Client RAM.** Choose how much memory the client gets. 1 or 2 GB is enough for one client.
- **Spoof hardware IDs.** Off by default for new installs. If you used Microbot before this update, your setting is kept. When on, each account sends its own `random.dat` seed instead of your computer's. Changes apply on the next client start.
- **Proxies.** Optional, SOCKS5 only. A character you added through a proxy switches back to it when you select it. With a Jagex account, the login window and the launcher's Jagex requests also go through the proxy.
- **Create new accounts.** On the Microbot++ tab, lifetime supporters can have new Jagex accounts made, with or without one of their own SOCKS5 proxies. Each one appears in the account list when it is ready, linked to its proxy if they picked one. Admins also get the test accounts they started on the dashboard. Microbot keeps the sign-in details; contact us on Discord if an account ever has to sign in again. With **Sign up myself** you make them in your own browser through your own proxies, one after the other: the Launcher suggests a name and password, and admins also get a birth date and an email address whose code shows up in the Launcher. Microbot doesn't keep those passwords.
- **Microbot account and dashboard.** Signing in is optional and is not your Jagex account. Once you're signed in, the left pane shows your [Microbot dashboard](https://dashboard.microbot.cloud): your linked clients, what they're running, the XP they're making and your bot alerts.
- **Setup guide.** On first start a short guide explains which account you have and what to check before you play. Open it again from the menu at any time.

The launcher keeps its files in `~/.microbot` (`%USERPROFILE%\.microbot` on Windows). The client logs go to `~/.runelite/logs/client.log`.

## Development

You need [Node.js](https://nodejs.org/) 20 or newer. Electron is installed as a dev dependency, so you don't need it globally.

```bash
git clone https://github.com/chsami/Microbot-Launcher.git
cd Microbot-Launcher
npm ci
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the launcher with debug logging |
| `npm run dev:mock` | Starts it with fake in-memory Microbot accounts (see below) |
| `npm test` | Runs the Jest tests |
| `npm run test:coverage` | Runs the tests with a coverage report in `coverage/` |

### Environment variables

| Variable | Use |
| --- | --- |
| `MICROBOT_API_URL` | Points sign-in at another Microbot API, e.g. a local one |
| `MICROBOT_DASHBOARD_URL` | Shows another dashboard in the left pane after sign-in |
| `MOCK_AUTH=1` | Replaces the real Microbot API with in-memory accounts that reset on restart |
| `MOCK_USERS` | Accounts for mock mode, as JSON (`[{"email":"demo@site.com","password":"Password1"}]`) or `email:password` pairs separated by commas |
| `MOCK_LATENCY_MS` | Delay added to every mock request, in milliseconds |
| `MOCK_FAIL_PCT` | Percentage of mock requests that fail (0-100) |

`npm run dev:mock` sets mock mode with two accounts: `demo@microbot.com` / `DemoPassword123` and `test@example.com` / `TestPassword123`.

### Building installers

```bash
npx electron-builder --win
npm run linux
npm run mac
```

Run each one on the platform it builds for. Installers land in `dist/`. Windows builds an NSIS installer, Linux builds an AppImage and a snap, and macOS builds a dmg and a zip.

## Contributing

1. Fork the repository and branch off `development`.
2. Make your change and run `npm test`.
3. Open a pull request against `development`. Add a screenshot or GIF if you changed the interface.

`development` is the default branch. Every merge into it publishes a test build, *Microbot Launcher Dev*, as a GitHub pre-release. It keeps its files in `~/.microbot-dev`, so it can run next to the normal launcher. Releases go out by merging `development` into `main`.

## YouTube

[![Microbot on YouTube](https://github.com/user-attachments/assets/f15ec853-9b92-474e-a269-9a984e8bb792)](https://www.youtube.com/channel/UCEj_7N5OPJkdDi0VTMOJOpw)

## Discord

[![Discord](https://discord.com/api/guilds/1087718903985221642/widget.png?style=banner1)](https://discord.gg/zaGrfqFEWE)

Questions? Join the [Discord](https://discord.gg/zaGrfqFEWE) server.

