# Vundu Docker Studio     [![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/MindFarter/vundu-docker-studio)

**Version 0.0.3** · Made by [MindFarter](https://github.com/MindFarter) · [MIT licence](LICENSE) · [Changelog](CHANGELOG.md) · [Interactive floorplan](docs/floorplan.html)

A visual, dark-mode management studio for Docker, made for people who don't code.
Sign in with a **passkey** (fingerprint, face, PIN or security key). No passwords. Run it on your own computer or on a server.

> Anyone who can open this page can control Docker on that machine. Keep it on `localhost`, or put it behind HTTPS (see [Run it on the web](#run-it-on-the-web)).

## What you can do

| Page | What it does | Powered by |
|---|---|---|
| **Servers** | **Connect your web servers over SSH and manage their apps from the same screen**: start, stop, update, read logs, deploy. LOCAL and WEB apps are shown apart | built in ([ssh2](https://github.com/mscdex/ssh2)) |
| **Library** | **Pick a project folder, get a Docker image, deploy it as an app in a few clicks.** Detects Node.js, Python, PHP and static websites, or uses your own Dockerfile | built in |
| **Containers** | See every app, live CPU and memory, start / stop / restart / remove, read logs, open the app in one click, **run any app from Docker Hub** with a simple form | Docker Engine API (inspired by Dockly, lazydocker, ctop) |
| **Recipe** (button on a container) | Turns a running container into a `docker-compose.yml` you can keep and share | built in |
| **Images** | Download and remove images, **check for updates** | [lstags](https://github.com/ivanilves/lstags) |
| **Volumes** | See and delete stored data | Docker Engine API |
| **Projects** | Start a WordPress, Laravel, Next.js ... project from a template, then Start / Stop it | [kool](https://github.com/kool-dev/kool) |
| **Map** | See which running containers talk to each other | [decompose](https://github.com/s0rg/decompose) |
| **Publish** | Put your project's README on Docker Hub / Quay / Harbor | [docker-pushrm](https://github.com/christian-korneck/docker-pushrm) |
| **Settings** | Add or remove passkeys (add one per device) | built in |
| **Credits** | Thanks to every upstream author | |

## From folder to running app (Library)

1. **Library → + Add a project**, then choose the folder that holds your project.
   `node_modules`, `.git` and similar folders are left out automatically.
2. Click **Build image**. Watch the live log. The Studio writes the Dockerfile for you
   (or uses yours) and saves the image in your Library.
3. Click **Deploy**, check the port, click **Deploy** again. Your app is running; use **Open** on the Containers page.

| Your folder has | Treated as | App port |
|---|---|---|
| `Dockerfile` | your own Dockerfile (used as-is) | from `EXPOSE`, or you type it |
| `package.json` | Node.js (runs `npm start`, or `server.js` / `app.js` / `index.js`) | found in the code, else 3000 |
| `requirements.txt` + `app.py` / `main.py` / `server.py` / `run.py` | Python | found in the code, else 8000 |
| `index.php` or `composer.json` | PHP (Apache) | 80 |
| `index.html` | static website (nginx) | 80 |

**Your app must listen on `0.0.0.0`**, not only `localhost`, or it can't be reached from outside its container. The build log warns you if it spots this.

### Local or web server?

A badge in the top-left of the Studio always says where you are:

- **LOCAL (yellow)**: the Studio runs on this computer. Deployed apps run here and are opened at `http://localhost:PORT`.
- **WEB SERVER (orange)**: the Studio runs on a server (`PUBLIC_URL` is not localhost). Deployed apps run **on that server** and anyone who can reach the port can open them. Open the port in your firewall, or put it behind your reverse proxy.

The Deploy dialog repeats this, with the exact address, before you click anything. To run a project on a web server, either connect that server under **Servers** and pick it in the Deploy dialog, or open the Studio on the server itself.

## Manage web servers (Servers)

The Studio can manage Docker on other machines, so one screen controls your computer **and** your web servers.
The **Containers** page shows a yellow **LOCAL** section and an orange **WEB** section for each connected server.

**Connect a server** (Servers → + Connect a server):

1. The Studio shows one line. Log in to your server once and run it. It adds the Studio's own key to `~/.ssh/authorized_keys`.
   The key is restricted (`restrict,command="docker system dial-stdio"`), so it can only talk to Docker, never open a shell.
2. Type a name, the server address, the Linux user (it must be allowed to use Docker, for example be in the `docker` group) and the SSH port.
3. Click **Check connection**. The Studio shows the server's **fingerprint**: compare it with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server, then click **Trust and connect**.
   If that fingerprint ever changes, the Studio refuses to connect.

**What you can do on a server:** everything on the Containers, Images and Volumes pages (use the picker), plus:

- **Update**: downloads the newest version of the app and recreates it with the same ports, settings and saved data.
  The old one is kept until the new one is running and is put back if anything fails.
  Apps started from the Library are updated by rebuilding in the Library and deploying again.
- **Deploy to a server** from the Library: the project image is sent to the server over SSH, then started.

Needs Docker 18.09 or newer on the server. Only Docker is used on the server; nothing is installed there.

## Quick start (Docker, recommended)

```bash
git clone https://github.com/MindFarter/vundu-docker-studio.git
cd vundu-docker-studio
docker compose up -d --build
```

Open <http://localhost:3000> and click **Create my passkey**. Done.

## Quick start (without Docker)

Needs Node.js 22+ and Docker.

```bash
npm ci
npm run tools      # downloads the 4 pinned tools and verifies their SHA-256
npm start          # http://localhost:3000
```

## Run it on the web

Passkeys only work on `localhost` or over **HTTPS**, and are tied to the exact address you type.

1. Put a reverse proxy with HTTPS in front, for example [Caddy](https://caddyserver.com/):
   ```
   studio.example.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```
2. Tell the Studio its address: `PUBLIC_URL=https://studio.example.com docker compose up -d`
3. Read the one-time setup code from `docker logs vundu-docker-studio` and enter it on first visit.
   (It stops a stranger from claiming a fresh install. It is not needed on `localhost`.)

| Setting | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:3000` | The exact address in the browser. Must match for passkeys. |
| `PORT` | `3000` | Port |
| `STUDIO_WORKSPACE` | `/opt/vundu-workspace` | Where Projects are created (same path inside and outside the container) |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where passkeys are stored |

**Lost your passkey?** Delete `auth.json` from the data folder (`docker volume rm vundu-docker-studio_studio-data`) and create a new one.

## Security notes

- **Servers:** the Studio's SSH key lives in `data/hosts.json` (mode 600, inside the `studio-data` volume). Anyone who can read it can reach your servers' Docker, which is root-equivalent. Protect backups of that folder like a password. Use a dedicated Linux user on each server, and remove a server in the Studio and its line in `authorized_keys` to revoke access.
- A server's fingerprint is pinned the first time you trust it. A different one is refused.
- Docker socket access is root-equivalent. Treat the Studio like an SSH login.
- Passkey login with user verification required; session cookie is HttpOnly + SameSite=Strict; sign-in attempts are rate-limited.
- No shell is ever used to run the tools. All names are validated first.
- Docker Hub passwords typed on the Publish page are used for that one run and never stored.

## Floorplan

```
 Browser (public/)                 Server (server/)                    Outside world
┌────────────────────┐   JSON    ┌───────────────────────┐
│ index.html         │  /api/*   │ index.js   routes     │
│ library.js build+deploy│──► Docker build API (uploaded folder → image)
│ hosts.js   SSH servers │──► your web servers (SSH → docker system dial-stdio)
│ app.js   9 pages   │
│ tar.js   packs folder ────────► │ auth.js    passkeys   │──► data/auth.json
│ style.css  dark+   │           │ docker.js  Engine API │──► /var/run/docker.sock
│ webauthn (vendor)  │           │ tools.js   CLI runner │──┐
└────────────────────┘           └───────────────────────┘  │  tools/bin (pinned, verified)
                                                            ├─► decompose  → Map
 scripts/fetch-tools.sh ── downloads + SHA-256 check ──────►├─► lstags     → Updates
 Dockerfile / docker-compose.yml ── packaging              ├─► kool       → Projects
 licenses/ + THIRD_PARTY_NOTICES.md ── attribution         └─► docker-pushrm → Publish
```

The full, clickable floorplan is [`docs/floorplan.html`](docs/floorplan.html): download it and open it in a browser (or view it on GitHub Pages / htmlpreview). It is generated with the Floorplan tool; ask Claude to "update the floorplan" after changes, then re-export it to `docs/`.

| Path | Purpose |
|---|---|
| `public/` | The whole interface. Plain JavaScript, no build step |
| `server/` | The small server files above |
| `public/tar.js` | Packs your folder in the browser; the server reads it with the same code |
| `scripts/fetch-tools.sh` | The only place tool versions and hashes live |
| `test/` | `npm test` |
| `licenses/` | Full licence text of every upstream project |

## Pinned versions

decompose 1.11.8, kool 3.11.0, lstags 1.2.23, docker-pushrm 1.9.0. npm dependencies are pinned to exact versions.
To upgrade a tool: edit its version and hash in `scripts/fetch-tools.sh`, then update `CHANGELOG.md` and `THIRD_PARTY_NOTICES.md`.

## Troubleshooting

- `docker compose up --build` stops with **"Could not resolve host"**: your Docker's build network has a DNS problem. Build with the host network instead:
  `docker build --network host -t vundu-docker-studio:local .` then change `build: .` in `docker-compose.yml` to `image: vundu-docker-studio:local`.
- A passkey page says "Passkeys are tied to the address": open the Studio at the exact `PUBLIC_URL`.
- A server says "did not accept the Studio's key": run the line shown in the Connect dialog on that server, as the same Linux user you typed.

## Known limits

- The "Update available" check needs the image to exist in a public registry. Images you built yourself show nothing.
- lstags (2022) is too old for Docker 29's default API, so the Studio sets `DOCKER_API_VERSION=1.44` for it. Override with the same environment variable if your Docker needs another.
- Map: run outside a container as root for the deepest scan; otherwise it uses `netstat` inside each container, which minimal images may lack.
- Servers: Update checks, Map, Projects and Publish work on the Studio's own machine only. Apps managed through Compose can be updated here, but Compose will not know the container was recreated.
- Library uploads are limited to about 290 MB and are built in memory. Databases and multi-container apps are not set up for you (use your own Dockerfile, or the Projects page).
- Library projects are stored as Docker images on this machine. To run one on a server, use **Deploy** and pick the server: the image is sent over SSH.
- Only 64-bit Linux (amd64 and arm64; lstags amd64 only). Windows/macOS: run the Docker image.

## Credits and licence

Vundu Docker Studio is [MIT](LICENSE), made by [MindFarter](https://github.com/MindFarter). It builds on the work of Liran Tal (Dockly), Jesse Duffield (lazydocker), Bradley Cicenas (ctop), s0rg (decompose), Kool Dev (kool), Ivan Ilves (lstags) and Christian Korneck (docker-pushrm).
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
