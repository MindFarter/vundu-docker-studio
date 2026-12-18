# Third-party notices

Vundu Docker Studio is MIT licensed (see `LICENSE`). It is built on, and gives credit to, the open-source
projects below. Full licence texts are in the [`licenses/`](licenses/) folder. Thank you to every author.

## Tools run by the Studio (downloaded at install time, version-pinned and SHA-256 verified)

| Project | Author | Version | Licence | Used for |
|---|---|---|---|---|
| [decompose](https://github.com/s0rg/decompose) | s0rg | 1.11.8 | MIT | Map page (container connections) |
| [kool](https://github.com/kool-dev/kool) | Kool Dev Sistemas de Informacao LTDA | 3.11.0 | MIT | Projects page (ready-made templates) |
| [lstags](https://github.com/ivanilves/lstags) | Ivan Ilves | 1.2.23 | Apache-2.0 | Check for updates |
| [docker-pushrm](https://github.com/christian-korneck/docker-pushrm) | Christian Korneck | 1.9.0 | MIT | Publish page (README to registry) |

These are separate programs. The Studio runs them as-is and does not modify them.
Apache-2.0 notice (lstags): licensed under the Apache License, Version 2.0; a copy is in `licenses/lstags.LICENSE`.

## Inspiration (no code copied)

| Project | Author | Licence | What inspired |
|---|---|---|---|
| [Dockly](https://github.com/lirantal/dockly) | Liran Tal | MIT | Container list and actions |
| [lazydocker](https://github.com/jesseduffield/lazydocker) | Jesse Duffield | MIT | All-in-one view, logs |
| [ctop](https://github.com/bcicen/ctop) | Bradley Cicenas | MIT | Live CPU / memory view |

These three are terminal apps and cannot be embedded in a web page. The Studio re-creates their
features through the Docker Engine API instead.

## npm libraries (exact versions pinned in `package.json`)

| Library | Licence |
|---|---|
| express 5.3.0 | MIT |
| dockerode 5.0.1 | Apache-2.0 |
| @simplewebauthn/server 14.2.1 and @simplewebauthn/browser 14.2.0 | MIT |
| ssh2 1.17.0 (Brian White, SSH connections to servers) | MIT |

Their own dependencies carry their own licences; see `node_modules/*/LICENSE` after `npm install`.
