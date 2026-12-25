# Contributing

Thanks for helping. Issues and pull requests are welcome. Everything here runs on your machine with your own keys:
nothing else is needed to run it, change it or test it.

## Quick start

You need Node 22.18 or later (the tests run TypeScript directly), pnpm 9 (`corepack enable` gives you the version
this repository names in package.json), ffmpeg on the PATH, and git.

```sh
git clone https://github.com/bobby663698/bobbyfilm && cd bobbyfilm
pnpm install                 # also builds Editor's editor (packages/bobbyfilm: build:ui)
pnpm --filter bobbyfilm exec playwright-core install chromium-headless-shell
pnpm dev                     # Editor from this checkout, with a sample film
pnpm test
```

From the root:

| Command | What it does |
| --- | --- |
| `pnpm dev` | Editor from source (packages/bobbyfilm's `dev`), apart from an installed BobbyFilm |
| `pnpm dev:desktop` | the desktop app from source, as "BobbyFilm Dev" |
| `pnpm test` | every package's tests |
| `pnpm typecheck` | every package's types |
| `pnpm build` | Editor's editor and the desktop app's window |
| `pnpm audit:public` | what must not be in a public repository: secrets (gitleaks), home folders, paths out of the repository, prose in another language than English outside the translations, dependencies outside this workspace |
| `pnpm check:pack` | packs `bobbyfilm` as npm would get it, lists its files and checks them |
| `pnpm changeset` | adds a changeset to your pull request (below, Releases) |

`pnpm --filter <package> <script>` runs one package's script; the packages are `bobbyfilm`, `@bobbyfilm/shared` and
`@bobbyfilm/desktop`.

## Layout

```
packages/bobbyfilm/   npm `bobbyfilm`: the format, the CLI and Editor
  SPEC.md              the film format
  SYSTEM_PROMPT.md     what `bobbyfilm` prints for agents: where they are and how to work with the person
  manual/              BobbyFilm's own skill that goes with no plugin, listed after it: the media
  plugins/             BobbyFilm's own plugins, each a folder: its workbench, its skills (skills/<name>/), its commands
  bin/                 the `bobbyfilm` command
  src/                 reading bobbyfilm.html, the host that draws frames in a headless browser, look and render
  editor/server/       Editor's server: projects, edits, history, exports, media providers
  editor/ui/           Editor's editor (React, built with Vite into editor/ui/dist, which the server serves)
  editor/client.mjs    how the command finds or starts Editor
  test/                pages the tests draw
  scripts/             `pnpm dev`; product.mjs (which build the package is, below)
packages/shared/     `@bobbyfilm/shared`: what the desktop app's chat shares with its main process (not published)
apps/desktop/        the desktop app (Electron)
  src/                 the main process: windows, Editor, the agents, updates
  shell/               the window's page: Editor's editor (from packages/bobbyfilm) with the chat beside it
  chat/                the chat (React)
  scripts/             start (from source) and release (a build)
skills/              the skill that points coding agents to the manual
scripts/             the public audit, the package check
docs/                pictures for the README
```

## packages/bobbyfilm: the format, the CLI and Editor

`pnpm dev` runs Editor on port 4848, with its state and exports in `packages/bobbyfilm/.dev/` (git-ignored), beside an
BobbyFilm you have installed; its projects are in the library every BobbyFilm shares. It opens a sample film in your browser, rebuilds the editor
when `editor/ui` changes (reload the page), and restarts Editor when `editor/server` or `src` change. Ctrl+C stops it.

`pnpm --filter bobbyfilm test` runs its tests and `pnpm --filter bobbyfilm typecheck` checks the server's and the
editor's types (and `pnpm --filter @bobbyfilm/film typecheck` the film library's; its tests, in its own folder
`plugins/film`, run with the package's). One file, or one test in it, from the repository's top:

```sh
node --test plugins/film/lib/film-doc.test.mjs
node --test --test-name-pattern="split" plugins/film/server/film.test.mjs
```

### Trying a change with a coding agent

While `pnpm dev` runs, `packages/bobbyfilm/.dev/bin/bobbyfilm` (`bobbyfilm.cmd` on Windows) is your checkout's command
on that Editor. Ask Codex, Claude Code or any coding agent for a film and tell it to run that command instead of the
skill's `npx -y bobbyfilm@latest` (the release); the manual names the same command, so it keeps using it. Your films
appear in the Editor `pnpm dev` opened. Its state is in `packages/bobbyfilm/.dev/` and its port is its own, so an
installed BobbyFilm, its Editor on port 4747 and `~/.bobbyfilm` are left alone; projects are the one thing they share:
every BobbyFilm uses the same library, the one Editor's Settings chose (kept in `~/.bobbyfilm/prefs.json`, which
`BOBBYFILM_SHARED_HOME` points it at), by default `~/Movies/BobbyFilm/Projects` on macOS. A test that must stay apart
sets `BOBBYFILM_LIBRARY` and leaves `BOBBYFILM_SHARED_HOME` unset.

To make your checkout the `bobbyfilm` your agents use everywhere, `npm link` in `packages/bobbyfilm` (`npm unlink -g
bobbyfilm` undoes it). That one shares `~/.bobbyfilm` and port 4747 with an installed BobbyFilm; of two Editors, the
newer version replaces the older.

## packages/shared: what the clients share

`@bobbyfilm/shared` holds what the desktop app's chat reads: a chat turn and its events, how an agent's activity
reads, prompt references, title limits and Markdown parsing.

`pnpm --filter @bobbyfilm/shared test`, `pnpm --filter @bobbyfilm/shared typecheck`. It is not published: the
workspace reads its TypeScript in `src/` as it is, and the desktop app bundles it.

## apps/desktop: the desktop app

```sh
pnpm dev:desktop                              # builds the window's page, then runs the app as "BobbyFilm Dev"
pnpm --filter @bobbyfilm/desktop test
pnpm --filter @bobbyfilm/desktop typecheck
```

Run from source, the app is its own "BobbyFilm Dev": its own name, data folder, Editor home and port, so it never
shares a window or a Editor with an installed BobbyFilm. Its projects are in the same library as every BobbyFilm's.
Its renamed copy of Electron lives in `apps/desktop/.dev/` (git-ignored), signed only for this machine: you need no
certificate to run or change it. Its window's page imports Editor's editor
from `packages/bobbyfilm` as source, so a change to Editor shows in the app at its next start.

`pnpm --filter @bobbyfilm/desktop release` builds an installable app into `apps/desktop/.release/` (git-ignored),
unsigned unless `BOBBYFILM_SIGN_IDENTITY` and `APPLE_TEAM_ID` are set. A build you make is yours to try; before you
distribute one, read [TRADEMARK.md](TRADEMARK.md): a fork published as its own needs its own name and icon.

## The update feed and product.json

`packages/bobbyfilm/product.json` says where the desktop app looks for updates. It is empty in the repository, so a
desktop build of your own never looks for them (`pnpm --filter @bobbyfilm/desktop release` is not an official build).
The official feed is in `product.official.json`; the package npm publishes and the official desktop app carry it.
It is the GitHub Releases asset folder of the latest release:
`https://github.com/bobby663698/bobbyfilm/releases/latest/download`. Such an address is used as it is — the release's
files sit side by side, there is no `win/x64` under it; any other address (e.g. a downloads bucket's public address
`https://dl.example.com/desktop`) gets `<feed>/win/x64`, `<feed>/mac/arm64` (and `mac/x64`, `linux/x64`) appended, each
holding `latest.yml` (stable) and `beta.yml` (beta) with the installers beside them. The placeholder
`https://<download-domain>/desktop` is not buildable, and an official build stops until a real address is set (or
`BOBBYFILM_UPDATES_URL` / `release_win.py --feed=https://…` gives one).
electron-builder writes each build's feed into `resources/app-update.yml`. `scripts/release_win.py` builds the official
app by default (`--no-official` leaves updates off).
Media services are connected with your own keys: in Editor,
Settings → Services, or each service's variable in the environment (`ELEVENLABS_API_KEY`, `OPENAI_API_KEY`, …).

## Releases

Every pull request that changes what a package's users get carries a **changeset**: run `pnpm changeset`, pick the
packages it changes (`bobbyfilm`, `@bobbyfilm/desktop`, `@bobbyfilm/shared`) and how much (`patch` for a fix, `minor`
for something new; `major` only by agreement), and write a line for the changelog, as a user would read it. Commit the
file it writes in `.changeset/`. A change to tests, docs or CI alone needs none (`pnpm changeset --empty` says so).
Each line in the changelog links its pull request and thanks its author.

All the packages share one version. When changesets reach `main`, the release workflow opens a "Version packages"
pull request that bumps it and writes the changelogs; merging it publishes `bobbyfilm` to npm (with provenance, from CI
only). Then a maintainer pushes the tag `v<version>`: the desktop workflow builds the app, signs and notarizes it, and
puts the release whole into BobbyFilm's downloads bucket. Nobody gets it until a maintainer publishes it to a channel
(beta, or stable, possibly to a share of installs first); the website's download links and the apps' update checks
follow what each channel names. With the feed on GitHub Releases that step is
`node apps/desktop/scripts/publish-github.mjs <version> [--zip <portable zip>] [--sums <SHA256SUMS.txt>] [--notes <file>]`
(token from `GITHUB_TOKEN` or git's stored github.com sign-in): it checks the build against `latest.yml`, makes a draft
release for `v<version>`, uploads the installer, its `.blockmap`, the zip and then `latest.yml` and `beta.yml` (the same
build on both channels), and only then publishes it, so `releases/latest/download` never names a file that is not
there. An already published version is refused (a version is never rebuilt). On a downloads bucket the step is
`node apps/desktop/scripts/publish-release.mjs <version> --channel beta|stable` (with the same R2 credentials
`upload-release.mjs` uses): it copies the version's files, `.blockmap`s and feed from `desktop/<version>/` to
`desktop/<platform>/<arch>/` (feed last), which is where `app-update.yml` points. On Windows an update installs
silently into the folder the app was installed in and opens again; the version it replaced is kept under
`update-backup/` in the app's data folder and put back if the new one does not reach its window on two launches.

### Versions

BobbyFilm follows Semantic Versioning, as VS Code, Electron and Node.js do:

- `x.y.0` is a **release**, which brings new things. It gets a GitHub Release with the installers and notes in the form
  below, and an announcement in Discussions.
- `x.y.z` is a **patch**: fixes only, shipped to the desktop app as soon as it is ready. It gets its own short GitHub
  Release.
- `x.y.0-beta.N` and `x.y.0-rc.N` are **test builds** before a release. They go to the beta channel and are marked
  Pre-release on GitHub.

A suffix always comes before the version it names (`0.6.0-rc.1` is older than `0.6.0`), and installed apps update only
to a higher version. So a fix after `0.5.0` is `0.5.1`, never `0.5.0-something`.

### Release notes

Every GitHub Release is written in English, in this form. Leave out any section with nothing in it. A patch has the
summary and the kinds of change it brings, but no highlights.

```markdown
<Summary: one to three sentences on what the release is about.>

## Highlights          (releases only: three to six, each a bold lead and a sentence or two)
## Upgrade notes       (what to know or do before updating, breaking changes first)
## What's changed
### Added             (then Changed, Fixed, Security, Deprecated, Removed)
- **<Area>:** one change a person would notice, in one line. (#123, thanks @author)
## For plugin developers
## Platform            (when a runtime or a system requirement changes)
## Install or update
## Contributors        (Code: outside authors and their pull requests. Reports and ideas: reporters whose issue led to a change.)
### New contributors   (as GitHub says it: "@x made their first contribution in #123")
**Full Changelog**: <compare link>
```

- **Wording.** Say what changes for the person, in the present tense, not what changed in the code. One change goes on
  one line, starting with its area: Desktop, Editor, Cut, Canvas, Browser, Community, Services, CLI, Windows, macOS or
  Linux.
- **Links and credit.** End each line with its pull request or issue. Credit outside authors and reporters on that line
  and again under Contributors. Their @handles notify them, and that notice is the thanks.
- **Leave out** file paths, commit hashes, tests and CI, except under For plugin developers.
- **Title and tag.** The title is `BobbyFilm x.y.z` and the tag `vx.y.z`. A release or a patch is marked Latest; a beta
  or an rc is marked Pre-release.
- **Before publishing,** check that every installer matches its update feed (size and SHA-512), that every link opens,
  and that every outside contributor is credited.

## Where to start

Issues labeled `good first issue` are small and say what is needed; `help wanted` ones are bigger. Say on the issue
that you are taking it, and open one before starting a large change, so nobody does it twice. Questions go to
[Discussions](https://github.com/bobby663698/bobbyfilm).

## What we keep small

- **The system prompt** ([SYSTEM_PROMPT.md](packages/bobbyfilm/SYSTEM_PROMPT.md)), what `bobbyfilm` prints for agents,
  is a few lines: where the agent is, how to be with the person, and that skills say how each kind of work is done.
  It holds nothing of any one kind of work, not what a film is nor any command: BobbyFilm's own skills
  ([manual/](packages/bobbyfilm/manual), and each plugin's in [plugins/](plugins)) hold that, each
  with the commands it uses: how a film is made and seen (the one rule: the picture depends only on t), its media, its
  canvas. A new part of BobbyFilm an agent works with gets a skill of its own there, never more words in the system
  prompt. No style advice or methods. If an agent gets
  something wrong, a word is added only when a skill was ambiguous; if a tool behaved oddly, the tool is fixed.
- **The format** ([SPEC.md](plugins/film/SPEC.md)): a new attribute of `bobbyfilm.html` is read in one place,
  [plugins/film/lib/film-doc.mjs](plugins/film/lib/film-doc.mjs), and described in the spec in the same pull request.
- **No adapters.** Pages use the web as it is; libraries load from pinned public CDNs.

## Adding a media provider

### Which services are built in

A built-in provider reads as a service BobbyFilm vouches for: people hand it their keys, their prompts and their
footage. So we hold one standard for every one:

- **An internationally known company, or a leading name in its field**, offering **its own** service (its own models,
  its own index, its own voices). These can be proposed directly.
- **Any other service** is welcome to show it belongs: open an issue first, before writing code, with material on
  - **scale**: the requests it serves, the customers or products that rely on it;
  - **stability**: its uptime, how long it has run, how it announces changes and retires models;
  - **privacy and security**: what it keeps of a request, for how long, where, and who can see it (its policy,
    links to it).

  We look at it with you, and say yes or no with the reason before you spend time on a pull request.
- **A service that resells or routes other companies' models** is not built in, however good its API: those models
  reach BobbyFilm through their makers, or through a provider that is already built in.

Every service, built in or not, works with BobbyFilm today through **Settings › Services › Custom services**: any
HTTP service with its address, a key if it has one, and a few words about it; the agent calls it from there, and the
key stays on the computer.

### What its pull request comes with

A provider is a plugin of its own, a folder in [plugins/](plugins/): its code `<id>.mjs`, which keeps the contract in
[contract.mjs](packages/bobbyfilm/editor/server/providers/contract.mjs) and imports what services share as
`bobbyfilm/service` only; its `plugin.json`, whose `service` says what its code does (what it makes and with which
models, where its key goes, its own pages: `node scripts/service-plugins.mjs --write` writes it from the code) and what
people read of it (its name and what it is in five languages, its website); and its `package.json`. Editor runs every
plugin that brings a service, in the order of their manifests. [plugins/groq/](plugins/groq/) is a small one to start
from. Its pull request comes with:

- **Tests against a fake service** on 127.0.0.1, beside its code, as `groq.test.mjs` does: what is sent, what lands in
  the project, and what the person is told when it fails. CI runs them with no key.
- **What the real service did**, in the description: the commands you ran with your own key, what they printed, and
  a sample of what it made (an audio file, a picture). **Never a key**: not in the code, the tests, the description
  or a screenshot. We do not ask for one.
- **Its mark** in [lib/provider-marks.ts](packages/bobbyfilm/editor/ui/src/lib/provider-marks.ts), from
  [Lobe Icons](https://github.com/lobehub/lobe-icons) or [Simple Icons](https://simpleicons.org) (a test holds every
  provider to having one).
- **Its pricing page**, as `pricingUrl` in its code: the service's own page, which Settings › Providers links as
  "Pricing". No price words or numbers of ours: they change on the service's side.
- **Every word it shows in Editor** in all five languages: en, zh-CN, ja, ko and es, its name and what it is in its
  plugin.json (`title`, `summary`). A key in a format of its own (a region with it, say) says so where it is pasted.
- **A changeset**.

Maintainers try a provider with their own key when they have one; otherwise it is merged on its tests and on what you
showed. When a service changes and its provider breaks, whoever added it is asked first.

## Pull requests

Keep each one to one change, with a test when it fixes a bug. `pnpm test` and `pnpm typecheck` must pass on macOS,
Windows and Linux (CI runs all three, and all three must pass), and `pnpm audit:public` must find nothing. A
maintainer reviews every pull request, and may ask for changes. It is squash-merged, so its title becomes the
commit's: name the part and the change, as the history does (`Editor: …`, `CLI: …`, `Desktop: …`). Add a changeset
when the change ships (above, Releases).

## License

What you contribute is under the [MIT license](LICENSE), like the rest of the code. There is no agreement to sign.

Be kind: see the [code of conduct](CODE_BF_CONDUCT.md). To report a security issue, see [SECURITY.md](SECURITY.md).
