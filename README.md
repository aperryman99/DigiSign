# DigiSign

LAN digital signage for Windows. One PC runs the **Control Center** (the admin app and web site), and any number of PCs run **DigiSign Display** (full-screen kiosk screens). Displays find the Control Center automatically over the local network.

## Installers

There are two Windows installers. Get them from the [Releases](https://github.com/aperryman99/digisign/releases) page, or build them yourself (below).

| Installer | Install it on | What it does |
| --- | --- | --- |
| `DigiSign-Control-Center-Setup-<version>.exe` | The one PC that manages content | Opens the Control Center. The admin site is also reachable from any browser on the LAN at `http://<control-center-ip>:7845/`. |
| `DigiSign-Display-Setup-<version>.exe` | Every screen PC | Runs full screen, connects to the Control Center it finds on the LAN, and starts automatically when the PC logs in. |

Both installers:
- install for all users (Program Files) and ask for admin rights once,
- add a Windows Firewall rule for the app, so the LAN traffic works without prompts,
- create Start menu and desktop shortcuts, and register a normal uninstaller.

Each app is locked to its role, so staff never see a Master/Slave choice. Both can be installed on the same PC for testing; they keep separate settings.

### First run
1. Install the Control Center and sign in with `root` / `testing123!`. You'll be forced to choose a new password.
2. Install the Display app on each screen PC. It shows up in the Control Center within a few seconds.

### Display shortcuts
| Keys | Action |
| --- | --- |
| Ctrl+Shift+R | Forget the Control Center and pair again |
| Ctrl+Shift+Q | Close the display (for troubleshooting) |

### Network
| Port | Protocol | Purpose |
| --- | --- | --- |
| 7845 | TCP | Admin site and display connections (Control Center) |
| 41234 | UDP | Discovery broadcast from the Control Center to displays |

The installers open these through the firewall. Displays and the Control Center must be on the same subnet for discovery.

### Data
Settings, admin accounts and uploaded media are kept per PC in `%APPDATA%\DigiSign Control Center` or `%APPDATA%\DigiSign Display`. Uninstalling keeps them, so a reinstall picks up where it left off.

## Building

Requires Node.js 20+.

```bash
npm install
npm start               # run from source (shows the Master/Slave chooser)
npm run dist:windows    # build both installers into dist/control and dist/display
npm run dist:control    # just the Control Center installer
npm run dist:display    # just the Display installer
```

The Windows build also works from Linux or macOS without Wine (see `scripts/build-windows.js`).

On Windows, `Start DigiSign.bat` runs from source, and `Start DigiSign (Test Slave).bat` runs a second copy with its own profile, so you can test both roles on one PC.

## Install website (Cloudflare Pages)

`site/` is a static install page. Visitors pick Display or Control Center and copy a one-line PowerShell command, for example:

```powershell
$DigiSignRole='Display'; irm https://<your-site>.pages.dev/install.ps1 | iex
```

`site/install.ps1` finds the latest GitHub Release, downloads the matching installer and runs it (asking for admin rights). Leave out `$DigiSignRole` to be asked which app; add `$DigiSignQuiet=$true;` for a silent install.

To update a PC that already has DigiSign, run `irm https://<your-site>.pages.dev/update.ps1 | iex`. `site/update.ps1` finds the installed apps (Display, Control Center or both), and if the latest release is newer it installs it silently and restarts the app, keeping settings and media. Set `$DigiSignForce=$true;` first to reinstall anyway.

The page builds the command from its own address, so it works on any domain.

To deploy: in Cloudflare, **Workers & Pages > Create > Pages > Connect to Git**, pick this repo, set **Framework preset** to *None*, leave **Build command** empty, and set **Build output directory** to `site`. Every push to `main` redeploys it.

The script needs at least one published release (see Releasing). The installers are too large for Cloudflare Pages (25 MB file limit), so they stay on GitHub Releases.

## Releasing

GitHub Actions (`.github/workflows/build.yml`) builds both installers on every push to `main` and attaches them to the workflow run.

To publish a release:

```bash
npm version patch       # bumps the version and creates a vX.Y.Z tag
git push --follow-tags
```

The tag build uploads both installers to a GitHub Release for that version.

## Not yet done
- **Code signing.** The installers aren't signed, so Windows SmartScreen shows "Windows protected your PC" the first time (More info, then Run anyway). Add a code-signing certificate (`CSC_LINK` / `CSC_KEY_PASSWORD` secrets) to remove that.
