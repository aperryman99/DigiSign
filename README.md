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

### Admin command line
The Control Center PC has a command line for account actions that are deliberately not in the web UI. It isn't in the Start menu, and on Windows it only runs from a Command Prompt opened with **Run as administrator**:

```bat
cd "C:\Program Files\DigiSign Control Center"
digisign-admin status
```

In PowerShell, type `.\digisign-admin` instead.

| Command | What it does |
| --- | --- |
| `status` | Show the settings file in use and count accounts and displays |
| `users list` | List accounts, roles and temporary passwords still in use |
| `users add <username> [--role admin\|owner]` | Create an account with a temporary password |
| `users reset-password <username>` | Set a temporary password and sign the user out |
| `users set-role <username> <admin\|owner>` | Promote or demote an account |
| `users remove <username>` | Delete an account and sign it out |
| `sign-out <username>` / `sign-out --all` | End web sessions without changing passwords |
| `update` | Install the latest GitHub release, then restart the Control Center |
| `update --check` | Only show whether an update is available |

- Temporary passwords are generated and shown once. The user must choose a new one at next sign-in.
- Changes apply immediately, whether or not the Control Center is running.
- `update` keeps accounts, displays and media. It updates this PC only, not the Displays.
- The last owner can't be removed or demoted.
- Every change is recorded (never the password) in `admin-cli.log` in the data folder.
- If more than one Windows user on the PC has Control Center data, the tool lists the folders and asks you to choose with `--data-dir "<folder>"`.

When running from source, use `npm run admin -- users list`.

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
npm test                # admin command line and sign-in tests
npm run dist:windows    # build both installers into dist/control and dist/display
npm run dist:control    # just the Control Center installer
npm run dist:display    # just the Display installer
```

The Windows build also works from Linux or macOS without Wine (see `scripts/build-windows.js`).

On Windows, `Start DigiSign.bat` runs from source, and `Start DigiSign (Test Slave).bat` runs a second copy with its own profile, so you can test both roles on one PC.

## Releasing

GitHub Actions (`.github/workflows/build.yml`) builds both installers on every push to `main` and attaches them to the workflow run.

To publish a release, bump the version and push to `main`:

```bash
npm version patch       # bumps the version in package.json (and makes a vX.Y.Z tag)
git push --follow-tags
```

When `main` has a version that has no GitHub Release yet, the build creates the `vX.Y.Z` release and attaches both installers. Pushes that don't change the version just build.

## Not yet done
- **Code signing.** The installers aren't signed, so Windows SmartScreen shows "Windows protected your PC" the first time (More info, then Run anyway). Add a code-signing certificate (`CSC_LINK` / `CSC_KEY_PASSWORD` secrets) to remove that.
