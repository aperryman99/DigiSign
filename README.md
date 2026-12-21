# DigiSign

LAN digital signage: one PC runs as the **master** (control center + web admin), any number of PCs run as **slaves** (full-screen kiosk displays). Slaves find the master automatically over the local network.

## Install (end users)

Download the latest installer from the [Releases](https://github.com/aperryman99/digisign/releases) page:

| Platform | File |
| --- | --- |
| Windows | `DigiSign-<version>-win-x64.exe` (installer) |
| Linux | `DigiSign-<version>-linux-x86_64.AppImage` or `DigiSign-<version>-linux-amd64.deb` |

On first launch, choose **Master** or **Slave**.

- **Master** opens the Control Center and serves the admin site at `http://<master-ip>:7845/`. First login: `root` / `testing123!` (you are forced to change it).
- **Slave** goes full screen and connects to the master it discovers on the LAN.

### Network ports
Allow these through the firewall on the master (Windows will prompt on first run):

| Port | Protocol | Purpose |
| --- | --- | --- |
| 7845 | TCP | Admin web UI + slave connections |
| 41234 | UDP | Master discovery broadcast |

Settings, uploads and the admin accounts are stored per machine in the app's user-data folder (`%APPDATA%\digisign` on Windows, `~/.config/digisign` on Linux).

## Development

Requires Node.js 20+.

```bash
npm install
npm start              # run the app
npm run dist:win       # build Windows installer into dist/ (run on Windows)
npm run dist:linux     # build AppImage + .deb into dist/ (run on Linux)
```

On Windows you can also double-click `Start DigiSign.bat`. `Start DigiSign (Test Slave).bat` runs a second instance with its own profile so you can test master and slave on one PC.

## Releasing

GitHub Actions (`.github/workflows/build.yml`) builds Windows and Linux installers on every push to `main` and attaches them to the workflow run as downloadable artifacts.

To publish a release:

```bash
npm version patch      # bumps version in package.json and creates a vX.Y.Z tag
git push --follow-tags
```

The tag build uploads the installers to a GitHub Release for that version.
