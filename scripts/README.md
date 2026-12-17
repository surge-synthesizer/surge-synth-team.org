# scripts/

Helper scripts run by CI or by hand. The two Python ones at the top level are
plain Python 3, stdlib only (`build-manual-pdf.py` additionally shells out to
`pandoc`); the `.mjs` gates are Node with no dependencies. `scope/` is the
exception: it needs `numpy` and `Pillow`, and CI never runs it.

---

## The gates

Six checks over `dist/`, run as one step by `pnpm gates` after `pnpm build`.
`build.yaml` runs them before uploading the Pages artifact, so a failure stops
the deploy; `checks.yaml` runs the same thing on branches and pull requests.
None is `continue-on-error`.

| | |
|---|---|
| `check-contrast.mjs` | every surface pair against its contrast floor |
| `check-manual-links.mjs` | anchors within a doc set, reported per manual |
| `check-links.mjs` | every internal link on every page, site-wide |
| `check-nav.mjs` | each page carrying the nav has its styles and wired dropdowns |
| `check-noindex.mjs` | unreleased and superseded pages carry `noindex`, nothing else does |
| `anchor-map.mjs` | every in-app help anchor Surge has shipped still resolves, and writes the tables the doc-set roots redirect by |

They all read the **built HTML**, never the sources. `rehype-slug` is what
decides an anchor's final name - it suffixes repeated headings - so a checker
that recomputed slugs would both invent failures and miss real ones.

Two are worth knowing in more detail.

**`check-links.mjs`** is the site-wide sweep, and the broadest net here: it
resolves relative links against the page carrying them rather than assuming
they are wrong, follows root-absolute ones, accepts files and redirect stubs,
and checks that any fragment names an id the destination actually renders. It
does not fetch external links - a build gate must not depend on the network.
It found eight dangling links on its first run, including four aimed at
`/manual-xt/`, which is a path on the *old* site.

**`check-noindex.mjs`** fails in both directions. An unreleased page that is
indexable competes with the shipped one; a shipped page that is not indexable
disappears from search. The nightly release notes are found by reading
`nightly: true` from the frontmatter rather than by matching a path, because
their URL is a version number that changes every release.

### When a count changes

Each gate prints a total. If one moves and the content did not, suspect the
checker's reach before the site: `check-manual-links.mjs` once walked a fixed
two levels deep, silently skipped an eight-page manual nested three deep, and
reported that everything resolved while 30 links dangled.

---

## cutover.mjs: what happens on a release

```sh
node scripts/cutover.mjs --dry-run   # what a release would promote, without writing
```

When a product cuts a stable release, its repo notifies this one, and
`receive-web-notification.yaml` commits the new `*-build-stable.json`. It then
runs this script, which publishes whatever nightly docs that release covers and
commits the result. The push deploys the site. So on release day nothing needs
doing by hand, as long as the drafts follow these conventions:

- **Draft notes are `changelog/nightlies.mdx`**, with `nightly: true` and
  `sidebar.hidden: true`. Its `version` says which release it describes:
  `1.2.0` covers only that release, and `1.2.x` covers any 1.2 release.
- **A draft manual is `manual-nightly/`**, a full copy of `manual/` with
  `version.json` saying what it documents (`{ "documentsVersion": "1.2 nightlies" }`).
  A product without one is left alone.

On a release whose version the draft covers:

- `nightlies.mdx` becomes `<version>.mdx`. Its title becomes `<Product> <version>`,
  its label and `date:` take the day of the run, its order moves one ahead of
  the previous release, and the nightly flags are dropped. A new `nightlies.mdx`
  is written from `nightlies.template`, for `<major>.<minor>.x`.
- `manual-nightly/` replaces everything in `manual/` except `archive/`, links into
  `/<product>/manual-nightly/` are rewritten to `/<product>/manual/`, and
  `manual/version.json` records `<major>.<minor>`. `manual-nightly/` stays as the
  working copy for the next version. Once that is pushed, the workflow starts
  `manual-pdfs.yaml` for the product, if `build-manual-pdf.py --list` names it,
  so its PDF follows the stable manual. The script hands the workflow those
  products as the `manuals` step output.

If the draft does not cover the release, for example a 1.1.1 hotfix while
`nightlies.mdx` says `1.2.0`, the script logs it and promotes nothing; write that
release's notes by hand. The script never touches anything already promoted, so
rerunning it is harmless.

The "draft changelog" notice on nightly notes comes from
`src/components/starlight/PageTitle.astro`, not from the file, so the promoted
page needs no editing. Sidebars, `/<product>/changelog/` and the other doc-set
redirects are all read from the folders at build time (`src/sidebar.ts`), so a
new release, a renamed chapter or a new product's manual needs no config edits.

What remains manual: writing the notes and the nightly manual. A PDF rebuild
that fails leaves the old PDF in place, which the daily report flags as stale.

---

## build-manual-pdf.py

Flattens an MDX manual under `src/content/docs/<slug>/manual/` into one PDF at
`public/<slug>-manual.pdf`, which the manual's Getting Started page links to.

```sh
python3 scripts/build-manual-pdf.py              # every manual
python3 scripts/build-manual-pdf.py spectrumworx # just one
python3 scripts/build-manual-pdf.py --list       # the manuals that have a PDF
```

CI does **not** run this - `ubuntu-slim` has neither `pandoc` nor a TeX
distribution, and installing a TeX would cost minutes per run. The PDFs are
committed artifacts; regenerate and commit them when you change manual content.
CI only *checks* that you did - see below.

Manuals are registered in the `MANUALS` table at the top, and in the `manual`
choices of `.github/workflows/manual-pdfs.yaml`. Pages are ordered by
their `sidebar.order` frontmatter, so the PDF follows the same order as the
sidebar, and each page becomes a chapter that starts on a new page. A manual's
`exclude` lists page stems to leave out, for site scaffolding that is not
manual content. No manual uses it at the moment.

### Content for one medium

Wrap a passage in `<webonly>` to keep it out of the PDF (the "PDF Manual" link
on each Getting Started page), or in `<pdfonly>` to keep it off the site. Leave
a blank line inside each tag so MDX still reads the contents as markdown.
`src/plugins/rehype-medium.ts` handles the site side.

### Layout

LaTeX settings live in `manual-pdf-preamble.tex`, and `manual-pdf.lua` is a
pandoc filter. Together they:

- **Keep images in place.** Figures are pinned where the page puts them
  (`[H]`) rather than floated, and capped at half a page tall.
- **Drop the "Figure N:" label.** The alt text already says "Illustration N: …".
- **Prevent widows and orphans.** That covers lines of a paragraph, a heading
  left at the foot of a page, and the first or last item of a list.
- **Set code at `\footnotesize`.** A line still too long wraps at a space, with
  a ↪ marking the break.

### Two rewrites happen before pandoc sees the text

Both exist because pandoc reads a temp file, not the page's own directory:

- **Relative image paths become absolute.** A page refers to
  `../../../../images/spectrumworx/x.png`; that resolves against the source
  file, not the temp file.
- **Site-absolute links become `https://surge-synth-team.org/…`.** A PDF has no
  site root, so `/ob-xf/manual/lfo/` would otherwise be a dead link.

### Fonts

Each manual is set in its product face from `src/layouts/tokens.css` (Saira
for OB-Xf, Rubik for SpectrumWorx, Lato for Surge XT) at the site's body and
heading weights (Light and SemiBold, but Regular and Bold for Lato), with IBM
Plex Mono for code. fontspec loads them by path
from `scripts/fonts/`, so nothing needs installing and every machine gets the
same PDF.

The site's own `.woff2` files can't be used: XeTeX reads only TTF/OTF, they
are variable fonts XeTeX can't pick a weight from, and they are web subsets.
The files here are static instances cut from the Google Fonts variable TTFs
with `fontTools.varLib.instancer` (Saira at `wdth=100`); Plex Mono and Lato,
which are static already, are used as Google ships them. Each family's `OFL.txt` sits beside it.

XeTeX has no glyph fallback, so a character the face lacks prints as nothing.
Anything in U+2190-2BFF (arrows, maths operators, ⌘ ⌥ and friends) is routed
through `newunicodechar` to `DejaVuSans-Symbols.ttf`, a subset of DejaVu Sans
to that range. The build prints pandoc's warnings even on success, so a
`Missing character` from outside that range still shows up.

### Gotcha: images carry `{alt=""}`

Pandoc 3.9 emits `\includegraphics[alt={…}]`, and the `alt` key only arrived in
`graphicx` in 2022 - against the TeX Live currently in use this fails with
`Package keyval Error: alt undefined` and no PDF. Setting an empty `alt`
attribute suppresses that key while keeping the figure caption. Drop the
workaround only after confirming the TeX everyone builds with is new enough.

### Staleness: `--check`

```sh
python3 scripts/build-manual-pdf.py --check
```

Reports whether each committed PDF predates the manual it was built from, and
exits non-zero if any does. `--json FILE` writes the same verdict for
`surge_report.py --stale-manuals` to fold into the daily Discord post, which
names the manual, both dates, and the command to fix it.

`build.yaml` runs this on every build with `continue-on-error`, so a stale PDF
shows as a warning in the Actions UI without failing the deploy, and is
announced on the days the report posts. If the report step itself fails there
is no Discord post at all, so the notice waits for the next run.

The rubric is **commit dates, not mtimes** - `git log -1 --format=%cI` over the
manual directory and `src/images/<slug>/` versus the same for the PDF. The
manual's `archive/` is left out of both the PDF and the dates. A fresh
checkout gives every file the same mtime, so mtimes would say nothing. Two
consequences:

- **The checkout must not be shallow.** `git log` on a depth-1 clone sees one
  commit and would call everything stale, so `build.yaml` sets
  `fetch-depth: 0`. The script detects a shallow clone and skips rather than
  crying wolf; if you ever see the check silently pass in CI, that is the
  first thing to look at.
- **Editing a manual and rebuilding its PDF in the same commit reads as
  fresh**, which is the intended workflow. A commit that touches a manual
  without changing rendered output still trips the check - rerun the script,
  commit the (possibly identical) PDF, and it goes quiet.

## scope/

Draws the oscilloscope animation in the OB-Xf oscillator band from a WAV of
the synth itself, so what the page shows is what OB-Xf actually outputs.

```sh
cd scripts/scope
python animate.py sweep.wav ../../src/content/products/ob-xf/images/oscillators-scope.webp \
    --still ../../src/content/products/ob-xf/images/oscillators-scope.png
```

The defaults in `render.py` and `animate.py` are the settings behind the
committed files, and rerunning the command above reproduces them pixel for
pixel. It takes a couple of minutes. The source recording, `sweep.wav`, is
two oscillators hard-synced with the slave swept upward, a little over five
seconds of 24-bit stereo; only its first two seconds are used.

- **`render.py`** draws one frame. The beam deposits equal charge per unit of
  time, so slow ramps burn bright and fast edges go faint, as on a real tube;
  `--lift` below 1 pulls those faint strokes back up, which the hard-sync teeth
  need to read at band size. Each channel is AC-coupled before drawing, and
  `--mode xy` plots left against right instead of two traces.
- **`animate.py`** renders a frame every `--step` seconds of audio, plays them
  forward then back so the loop has no jump, and writes an animated WebP and,
  with `--still`, the frame `FeatureBand` shows when paused or without
  JavaScript. The gain is fixed across all frames (`--peak`); scaling each
  frame to itself makes the traces pump.
- **`retime.py`** rewrites the frame durations of an existing WebP in place,
  without re-encoding, to change the speed: `python retime.py <file.webp> 72`.

Two things the size depends on:

- **Astro re-encodes the WebP**, keeping every frame and its duration, at its
  own default quality, which made this one 1.75 MB. The band passes
  `quality={75}` to bring it to about 1.55 MB.
- **Ping-pong doubles the frame count**: WebP cannot refer back to an earlier
  frame, so the return trip is stored again.

## surge_report.py

Generates the page published at
<https://surge-synth-team.org/reports/surge-repo-activity/> - a daily snapshot
of every repository in the `surge-synthesizer` org.

### What the report contains

1. **Open pull requests** - grouped by repo, oldest first, with author, age,
   and badges for draft / approved / changes requested, plus `stale` at 90+
   days.
2. **Activity** - two tables, a short window and a long window (7 and 90 days
   by default): merged PRs, newly opened issues, and closed issues per repo.
   Bars share one scale *within* a table, never across the two.
3. **New contributors** - authors whose *first ever* merged PR in the org
   landed in the last 30 days, with that PR, its repo, and merges since. Bots
   are excluded via the GraphQL `__typename`.
4. **Open issue age** - per repo, the open count, a stacked bar splitting the
   backlog into ≤ 1 week / ≤ 1 month / ≤ 1 year / > 1 year, those four counts
   as heatmap cells shaded by each bucket's share of that repo's backlog, and
   how many issues the repo closed in the last 30 days.
5. **Releases** - for each shipping product, when its nightly was last
   refreshed and what its latest stable release is, with ages.

Every repo name links to the tab its numbers came from - pulls, issues or
releases.

All windows derive from a single long-window fetch, so `--days`,
`--closed-days` and the 90-day table cost no extra queries between them.

The output is one self-contained HTML file - no external requests, follows the
viewer's light/dark preference, hover tooltips on every bar and cell.

### How it is published

`.github/workflows/build.yaml` runs it **before** `pnpm build`, on every push
to `master` and daily at 12:00 UTC. It writes into
`public/reports/surge-repo-activity/`, which Astro copies to the site root
untouched - no Astro page or route is involved.

CI commits nothing: the report is regenerated on each deploy, so there is no
daily churn in git history. The copy that *is* committed is a **fallback**.
The generate step is `continue-on-error`, so if the GitHub API is unavailable
the site still deploys with that last-committed copy, which shows its own
"Generated ..." timestamp rather than pretending to be current. Expect the
committed copy to look stale in `git log` - that is deliberate, not neglect.

After a successful deploy, and **only** on the scheduled run (or a manual
dispatch with `notify_discord` ticked), the workflow posts a one-line summary
plus the link to Discord via the `DISCORD_REPO_REPORTS_WEBHOOK` repository
secret. Ordinary pushes to `master` deploy without announcing, so the channel
does not get spammed. If the secret is missing the step logs and exits 0
rather than failing the run.

The same message carries a warning when a manual PDF has fallen behind its
manual, built by `stale_manual_notice()` from the JSON that
`build-manual-pdf.py --check` wrote earlier in the job. Nothing stale means
nothing added, so the usual message is unchanged.

### Authentication

- **CI** sets `GITHUB_TOKEN`, and the script talks to the GraphQL API directly
  over HTTPS. It needs no `gh` CLI - important, because the runner is
  `ubuntu-slim` and does not have one.
- **Locally**, with no token in the environment, it shells out to an
  authenticated `gh api graphql` instead.

Both paths are equivalent; only the transport differs.

`--public-only` is passed in CI and **must stay**. The site is public, and
without it the report names private org repos (`surge-xt2` currently shows up
in the 90-day activity table).

### Which products appear in the release section

`RELEASE_PRODUCTS` is an allowlist, not a skiplist, because several repos
publish "releases" that are really asset hosts - a manual PDF, a skin
library - and those sort to the top as the newest release. Add a repo there
when it becomes something people download.

`STABLE_RELEASE_SOURCE` handles products whose stable releases are cut in a
different repo from the one they are developed in. Surge XT is the only one
today: nightlies come from `surge`, but tagged releases live in `releases-xt`,
so without the mapping Surge would show no version at all. The row keeps the
product's name, links to the source repo, and says "via releases-xt".

Nightly rows use the release's `updatedAt`, not `publishedAt`. A nightly keeps
one tag and is re-uploaded in place, so `publishedAt` is when the tag was first
cut - years ago for Surge - while `updatedAt` tracks the newest asset. Ages
are computed from calendar dates so they always agree with the date shown
beside them.

### The Discord message is built in Python

`--discord-payload` writes the complete webhook JSON body, and the workflow
curls that file verbatim. Message wording lives in `main()`, not in the
workflow, so it can be tested by running the script.

The payload crosses from the build job to the deploy job as a job output. It
is deliberately single-line JSON, and the workflow uses `printf`, never
`echo`, to write it: the content contains a `\n` escape before the link, and
some shells' `echo` expands that into a real newline, which corrupts both the
JSON and `GITHUB_OUTPUT`'s `key=value` parsing.

### Gotcha: Discord needs a User-Agent

Discord sits behind Cloudflare, which **rejects urllib's default
`Python-urllib/x.y` agent with HTTP 403, Cloudflare error 1010** - before the
request ever reaches Discord. It looks exactly like a bad webhook secret but
is not. The workflow uses `curl`, which sends an acceptable agent of its own;
`post_to_discord()` in the script sets one explicitly. If you rewrite either,
keep the User-Agent.

The tell: a 403 with body `error code: 1010` is Cloudflare, whereas a genuinely
bad webhook returns 401/404 with a JSON body like
`{"message": "Unknown Webhook", "code": 10015}`.

### Read-only

Every GitHub call is a GraphQL **query**. `gh_graphql()` refuses to send any
document containing a mutation, so the script cannot write to GitHub even by
accident. The only outbound write is the Discord post, which lives in the
workflow, not the script.

### Running it by hand

```sh
# preview without touching the repo
python3 scripts/surge_report.py --out /tmp --open

# regenerate exactly what CI publishes
python3 scripts/surge_report.py --publish-dir . --public-only --out /tmp
```

Then `pnpm build && pnpm preview` to see it in place.

### Flags worth knowing

| flag | default | meaning |
|---|---|---|
| `--days` | 7 | short activity window |
| `--long-days` | 90 | long activity window; widened automatically if another window exceeds it |
| `--contrib-days` | 30 | new-contributor window |
| `--closed-days` | 30 | window for the closed-issues column in section 4 |
| `--org` | `surge-synthesizer` | org to report on |
| `--publish-dir` | - | site repo root; writes `public/reports/<slug>/` |
| `--slug` | `surge-repo-activity` | path under `/reports/` |
| `--site-name` | `surge-synth-team.org` | name in the page breadcrumb |
| `--summary-json` | - | writes headline counts as JSON |
| `--discord-payload` | - | writes the webhook body the deploy job posts |
| `--stale-manuals` | - | JSON from `build-manual-pdf.py --check`; stale PDFs are called out in the message |
| `--report-url` | - | link used in the Discord message |
| `--public-only` | off | exclude private repos entirely |
| `--discord-webhook` | - | post the markdown as an attachment (unused by CI) |

### Changing the report later

- **Add or change a section** - sections are built in `render_markdown()` and
  `render_html()`, which are deliberately parallel; update both so the `.md`
  and `.html` stay in step. Data is gathered once in `collect()`.
- **Add a data source** - add a search in `collect()` via `search_all()`,
  which paginates. GitHub caps any single search at 1000 results; the script
  warns on stderr if a query exceeds it rather than silently truncating. The
  long window is fetched once and the shorter windows are derived from it, so
  a new window costs no extra queries.
- **Colors** - the bucket ramp and the heatmap ramp are validated for both
  light and dark surfaces (monotone lightness, adjacent-step separation,
  single hue, contrast). If you change them, re-validate rather than
  eyeballing: the dark heatmap ramp originally failed with adjacent lightness
  gaps of 0.047 against a 0.06 floor, which would have made its five steps
  indistinguishable.
- **The age buckets** are the `BUCKETS` table near the top; `bucket_for()` and
  the markdown glyphs derive from it, so adding a bucket only needs an entry
  there plus a matching `--hm-*`/`--age-*` CSS token.

### Adding a second report

Write it to `public/reports/<slug>/index.html`, add a generate step to
`build.yaml` alongside the existing one, and extend the Discord message if it
should be announced. Nothing else in the site needs to change; there is
currently no index page at `/reports`, so `/reports/` itself 404s by design.
