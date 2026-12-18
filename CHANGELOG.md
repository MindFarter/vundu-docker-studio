# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.0.3] - 2026-12-18

### Added
- **Servers**: connect web servers over SSH and manage them from the same screen. The Studio makes its **own** SSH key
  (your personal keys are never used), shows one line to add on the server (restricted so the key can only talk to Docker),
  and shows the server's fingerprint to confirm. The fingerprint is pinned: a different one is refused later.
- **LOCAL and WEB are kept apart**: the Containers page has a yellow LOCAL section and an orange WEB section per server,
  with live CPU and memory for both, and the same start / stop / restart / logs / recipe / remove actions.
- **Update**: one click downloads the newest version of an app and recreates it with the same ports, settings, networks and
  saved data. The old one is kept until the new one runs, and is put back if anything fails.
- **Deploy to a server**: the Library's Deploy dialog can target any connected server. The image is sent over SSH first.
- Images and Volumes pages have a server picker.

### Changed
- The sign-in check is now one clearly named gate (`requireLogin`) in front of every `/api` route. Same behaviour, easier to review.
- The "Open" link of a WEB app points at that server's address.

### Fixed
- Downloading an image name without a tag (for example `nginx`) made Docker fetch **every** tag. It now fetches `:latest`.
- The Projects and Servers pages could print the word "null" or "false" when a list was empty.

## [0.0.2] - 2026-12-18

### Added
- **Library**: pick a project folder in the browser and the Studio turns it into a Docker image and keeps it in a Library.
  Detects Node.js, Python, PHP, static websites, or uses your own Dockerfile. Live build log, warnings for apps that only listen on localhost.
- **Deploy**: one dialog turns a Library project into a running container (name, port, restart, settings). Ports already in use are skipped automatically.
- **LOCAL / WEB SERVER badge**: always visible in the sidebar and on the sign-in page, repeated in the Deploy dialog with the exact address the app will be reachable at.
- Containers started from the Library show a "from Library" tag.
- Interactive floorplan of the code, exported to `docs/floorplan.html`.
- Link to the author, https://github.com/MindFarter, in LICENSE, README, Credits and package.json.

### Changed
- Version numbers restart at 0.0.x: the first release (previously labelled 0.1.0) is now 0.0.1.
- Port numbers are validated before a container is created.

## [0.0.1] - 2026-12-18

### Added
- Passkey-only sign-in (WebAuthn). No passwords. First passkey created on first visit; more can be added in Settings.
- Containers page: live CPU and memory, start / stop / restart / remove, logs, "Recipe" (docker-compose export), "Run an app" form.
- Images page (download, remove, update check via lstags), Volumes page.
- Projects page (templates via kool), Map page (decompose), Publish page (docker-pushrm).
- Credits page, THIRD_PARTY_NOTICES.md and full upstream licences in `licenses/`.
- Dockerfile and docker-compose.yml; runs locally or on the web.
- Version-pinned, SHA-256-verified tool installer (`npm run tools`).
- Pinned tools: decompose 1.11.8, kool 3.11.0, lstags 1.2.23, docker-pushrm 1.9.0.

[Unreleased]: https://github.com/MindFarter/vundu-docker-studio/compare/v0.0.3...HEAD
[0.0.3]: https://github.com/MindFarter/vundu-docker-studio/compare/v0.0.2...v0.0.3
[0.0.2]: https://github.com/MindFarter/vundu-docker-studio/compare/v0.0.1...v0.0.2
[0.0.1]: https://github.com/MindFarter/vundu-docker-studio/releases/tag/v0.0.1
