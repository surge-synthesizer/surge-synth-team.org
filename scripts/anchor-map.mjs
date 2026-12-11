/*
 * Build the anchor -> page tables that src/pages/surge-xt/[...set].astro
 * resolves old `#fragment` links against, and refuse to emit them if an anchor
 * shipped software still asks for has gone.
 *
 * Every Surge release before XT 1.4 compiled its in-app help as bare fragments
 * against a manual that was one page then and is several now. A fragment never
 * reaches the server, so the root of each doc set resolves it in the browser
 * from the anchors.json written beside it. Generating the tables from the built
 * HTML rather than from the MDX is deliberate: rehype-slug's output is what
 * actually ships, and it disambiguates repeated headings with a numeric suffix
 * that no reimplemented slugger would reproduce faithfully.
 *
 * A missing anchor is a broken in-app help link for an installed base nobody
 * can patch, so it fails the build rather than printing a warning.
 *
 * Run against dist/ after a build: node scripts/anchor-map.mjs
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const DIST = "dist";
const problems = [];

const html = (path) => readFileSync(join(DIST, path, "index.html"), "utf8");
const isRedirect = (page) => /<meta http-equiv="refresh"/i.test(page);
const mainOf = (page) => page.slice(page.indexOf("<main"), page.indexOf("</main>"));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));

function write(base, table) {
    writeFileSync(join(DIST, base, "anchors.json"), JSON.stringify(table, null, 2) + "\n");
}

/** Everything in a page's content a fragment can land on: headings, and the odd explicit anchor. */
function anchorsOf(page) {
    return [...mainOf(page).matchAll(/<(?:h[1-6]|a)\s(?:[^>]*\s)?(?:id|name)="([^"]+)"/g)]
        .map((match) => match[1])
        .filter((id) => !id.startsWith("starlight__") && id !== "_top");
}

/**
 * The pages directly under a doc set's root, in reading order. That order is
 * the sidebar's, not readdirSync's alphabetical one; a page the sidebar hides
 * - unreleased notes - goes last.
 */
function pagesOf(base) {
    const pages = readdirSync(join(DIST, base), { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() && existsSync(join(DIST, base, entry.name, "index.html")),
        )
        .map((entry) => entry.name)
        .filter((name) => !isRedirect(html(`${base}/${name}`)));

    const sidebar = [...html(`${base}/${pages[0]}`).matchAll(/href="\/([^"#]+)\/"/g)]
        .map((match) => match[1])
        .filter((path) => path.startsWith(`${base}/`))
        .map((path) => path.slice(base.length + 1))
        .filter((name, index, all) => pages.includes(name) && all.indexOf(name) === index);

    return [...sidebar, ...pages.filter((name) => !sidebar.includes(name))];
}

/*
 * Surge 1.9: by DOCUMENT ORDER rather than by name.
 *
 * ANCHORS is the list as the single-page manual rendered it, captured before
 * the split, and every one must still resolve. The split preserved the order
 * exactly, but not the slugs of repeated headings: two sections both titled
 * "LFOs" were `#lfos` and `#lfos-1` on one page, and are `#lfos` apiece on
 * eight. Matching by name silently drops `#lfos-1` - matching by position puts
 * it on the right page, which is why this reconstructs the original sequence.
 */
function surge19() {
    const BASE = "surge-xt/manual/archive/1.9";

    /** The 152 anchors the single-page 1.9 manual rendered, in document order. */
    const ANCHORS = json("scripts/anchors-1.9.json");

    /*
     * Anchors whose content has deliberately been removed, and the page that
     * used to hold them. anchors-1.9.json is left alone on purpose: it records
     * what a 1.9 binary may still ask for. Entries here are taken out of the
     * positional comparison so a deletion mid-document cannot shift everything
     * after it.
     *
     * - questions: a "come ask us on Discord" sign-off, redundant now that
     *   every page carries Contact in its nav. Not a parameter help target.
     */
    const RETIRED = {
        questions: "technical-reference",
    };

    const PAGES = pagesOf(BASE);
    const expected = [];

    for (const page of PAGES) {
        expected.push({ anchor: page, target: `/${BASE}/${page}/` });

        for (const match of mainOf(html(`${BASE}/${page}`)).matchAll(
            /<h[2-6][^>]*\sid="([^"]+)"/g,
        )) {
            expected.push({ anchor: match[1], target: `/${BASE}/${page}/#${match[1]}` });
        }
    }

    const map = {};

    for (const [anchor, page] of Object.entries(RETIRED)) {
        if (!PAGES.includes(page))
            problems.push(`1.9: #${anchor} is retired onto ${page}, which is not a page`);
        else map[anchor] = `/${BASE}/${page}/`;
    }

    const live = ANCHORS.filter((anchor) => !(anchor in RETIRED));

    if (expected.length !== live.length) {
        problems.push(
            `1.9: ${live.length} anchors expected after retirements, ${expected.length} rendered`,
        );
    }

    for (const [index, anchor] of live.entries()) {
        const found = expected[index];

        if (!found) break;

        /*
         * The slug is either unchanged, or the old one carried a disambiguating
         * suffix that a page of its own no longer needs. Anything else means the
         * sequences have slipped out of step and the rest is guesswork.
         */
        if (anchor !== found.anchor && anchor.replace(/-\d+$/, "") !== found.anchor) {
            problems.push(
                `1.9: position ${index}: #${anchor} does not line up with #${found.anchor}`,
            );
        }

        map[anchor] = found.target;
    }

    /*
     * Other names for anchors above. Surge 1.7 and 1.8 shipped help against
     * headings 1.9 renamed, and 1.9's own help asks for #reverb, which never
     * existed: the heading was always "Reverb 1". The last four are how the
     * old site's Astro build slugged headings the Jekyll one did not, so links
     * copied from its last years carry them.
     */
    const RESPELLED = {
        "assignable-controllers": "macros",
        "fx-bypass-character-and-master-volume": "fx-bypass-character-and-global-volume",
        "lfo-eg": "lfo-envelope-generator",
        "mpe": "mpe-options",
        "output-stage": "scene-output",
        "sinus": "sine",
        "reverb": "reverb-1",
        "scene-select-and-scene-mode-": "scene-select-and-scene-mode",
        "modulating-lfo-parameters-with-another-modulator": "modulating-lfo-parameters",
        "definition-of-scala-linear-keyboard-mapping-files-kbm": "definition-of-scala-kbm-files",
        "apply-tuning-at-midi-input--after-modulation-menu-options": "apply-tuning-options",
    };

    for (const [spelling, anchor] of Object.entries(RESPELLED)) {
        if (!map[anchor])
            problems.push(`1.9: #${spelling} respells #${anchor}, which is not in the table`);
        else map[spelling] = map[anchor];
    }

    write(BASE, map);

    /** Every help_url Surge 1.7-1.9 shipped, all against this manual. */
    const help = json("scripts/help-anchors-1.x.json");
    const unhelped = help.filter((anchor) => !Object.hasOwn(map, anchor));

    for (const anchor of unhelped) problems.push(`1.9: in-app help #${anchor} resolves nowhere`);

    return (
        `${ANCHORS.length} anchors from the 1.9 manual across ${PAGES.length} pages; ` +
        `${help.length - unhelped.length} of ${help.length} in-app help anchors from Surge 1.7-1.9`
    );
}

/*
 * The other doc sets: BY NAME, as the 1.9 manual cannot be, because these
 * manuals are still written. Nothing pins their headings in place, so a
 * position would mean nothing a release later.
 *
 * A page's own name resolves to the page, which is what a chapter heading on
 * the old single page has become. An anchor resolves to the first page that
 * renders it, and an anchor several pages repeat also answers to the suffix
 * the single page gave each repeat: `#waveshaper-1` is the second Waveshaper,
 * in Technical Reference. ALIASES cover headings that were renamed, as
 * "page" or "page#anchor", and win over the rest.
 */
function byName(base, aliases = {}) {
    const pages = pagesOf(base);
    const table = Object.fromEntries(pages.map((page) => [page, `/${base}/${page}/`]));
    const rendered = {};
    const seen = {};

    for (const page of pages) {
        rendered[page] = new Set(anchorsOf(html(`${base}/${page}`)));
        for (const id of rendered[page]) (seen[id] ??= []).push(page);
    }

    for (const [id, on] of Object.entries(seen)) table[id] ??= `/${base}/${on[0]}/#${id}`;

    // After every real id, so a heading that is genuinely "Reverb 1" keeps #reverb-1.
    for (const [id, on] of Object.entries(seen)) {
        on.slice(1).forEach(
            (page, repeat) => (table[`${id}-${repeat + 1}`] ??= `/${base}/${page}/#${id}`),
        );
    }

    for (const [from, to] of Object.entries(aliases)) {
        const [page, id] = to.split("#");

        if (!pages.includes(page) || (id && !rendered[page].has(id))) {
            problems.push(`${base}: alias #${from} -> ${to} does not resolve`);
        } else {
            table[from] = `/${base}/${page}/` + (id ? `#${id}` : "");
        }
    }

    write(base, table);

    return table;
}

const results = [surge19()];

/*
 * Renamed headings the old Surge XT manual's links, help included, still use.
 * Each points where the same parameter's help_url points in Surge today.
 */
const xt = {
    "modulationrouting": "modulation-routing",
    "the-scene-concept": "user-interface-basics#scenes",
    "other-sound-generation-parameters": "scene-controls#other-sound-shaping-parameters",
    "action-history": "user-interface-basics#undo-and-redo",
    "fx-bypass-character-and-global-volume": "header#fx-bypass-character-global-volume",
    "fx-section": "effects",
    "filter-algorithms": "technical-reference#filters",
    "mpe-options": "main-menu#mpe-settings",
    "multi-segment-envelope-generator-mseg": "modulation-routing#multi-segment-envelope-generator",
    "tuning-options": "main-menu#tuning",
    "reverb": "technical-reference#reverb-1",
};

const manual = byName("surge-xt/manual", xt);
byName("surge-xt/manual-nightly", { ...xt, "drag-and-drop": "user-interface-basics#dragdrop" });

/*
 * Every help_url a released Surge XT shipped, before 1.4 replaced bare
 * fragments with paths. Frozen: these binaries are in the wild for good.
 */
const help = json("scripts/help-anchors-xt.json");
const unhelped = help.filter((anchor) => !Object.hasOwn(manual, anchor));

for (const anchor of unhelped)
    problems.push(`surge-xt/manual: in-app help #${anchor} resolves nowhere`);
results.push(
    `${help.length - unhelped.length} of ${help.length} in-app help anchors from Surge XT 1.0-1.3`,
);

/*
 * From 1.4 Surge links its help straight to "chapter/#anchor", so nothing
 * resolves them on the way and a renamed heading breaks them outright. They
 * are checked against the manual that documents 1.4: the nightly one, until
 * the promotion stamps the stable one's version.json.
 */
const documents = json("src/content/products/surge-xt/manual/version.json").documentsVersion;
const against = parseFloat(documents) >= 1.4 ? "surge-xt/manual" : "surge-xt/manual-nightly";
const direct = json("scripts/help-urls-1.4.json");
let linked = 0;

for (const url of direct) {
    const [page, id] = url.split("/#");
    const path = `${against}/${page.replace(/\/$/, "")}`;

    if (!existsSync(join(DIST, path, "index.html"))) {
        problems.push(`${against}: in-app help ${url} names no page`);
    } else if (id && !anchorsOf(html(path)).includes(id)) {
        problems.push(`${against}: in-app help ${url} names no anchor on its page`);
    } else {
        linked++;
    }
}

results.push(`${linked} of ${direct.length} in-app help links from Surge XT 1.4, in ${against}`);

byName("surge-xt/manual-rack", {
    "the-vco-modules": "vco",
    "the-vcf-waveshaper-and-digital-combinator-modules": "vcf-waveshaper",
    "the-surge-effect-modules": "effects",
    "the-tuned-delays": "tuned-delays",
    "the-modulation--envelope-modules": "modulation",
    "mixer-and-manipulator-modules": "mixer",
});

byName("surge-xt/microtuning-guide", {
    "factory-tuning-library": "factory-library",
    "tuning-editor": "editor",
    "microtonal-step-sequencing": "step-sequencing",
    "tuning-note-claps": "note-claps",
    // The Discord sign-off, retired as the 1.9 manual's was.
    "questions": "note-claps",
});

byName("surge-xt/changelog");
byName("surge-xt/changelog/archive");

for (const problem of problems) console.log(`FAIL  ${problem}`);

if (problems.length) {
    console.log(`\n${problems.length} problem(s).`);
    process.exit(1);
}

console.log(`All resolve: ${results.join("; ")}.`);
console.log("Tables written to anchors.json at the root of each Surge doc set.");
