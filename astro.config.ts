import mdx from "@astrojs/mdx";
import starlight from "@astrojs/starlight";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import rehypeKeys from "./src/plugins/rehype-keys";
import rehypeMedium from "./src/plugins/rehype-medium";
import rehypeOSCase from "./src/plugins/rehype-oscase";
import {
    changelogEntry,
    changelogGroups,
    manualEntry,
    manualGroups,
    nightlyIn,
    products,
} from "./src/sidebar";

// Their doc-set roots are pages instead, which also resolve the #fragment links
// old builds still open: see src/pages/surge-xt/[...set].astro.
const SHIMMED = new Set(["surge-xt"]);

/*
 * Each doc set's root opens on its first page, and /<product>/changelog/ on the
 * newest shipped release. /<product>/changelog/nightly is a stable URL for the
 * draft notes, so links to them survive the draft being promoted.
 */
function docRedirects(product: string) {
    const routes: Record<string, string> = {};
    const [nightlyNotes] = nightlyIn(`${product}/changelog`);

    if (nightlyNotes) routes[`/${product}/changelog/nightly`] = `/${nightlyNotes.slug}/`;
    if (SHIMMED.has(product)) return routes;

    const roots = {
        "changelog": changelogEntry(product),
        "manual": manualEntry(product),
        "manual-nightly": manualEntry(product, "manual-nightly"),
    };

    for (const [set, entry] of Object.entries(roots)) {
        if (entry) routes[`/${product}/${set}/`] = entry;
    }

    return routes;
}

// https://astro.build/config
export default defineConfig({
    /*
     * The deployed origin. Without it Astro has no absolute base to build on:
     * og:url went out as http://localhost:4321/..., there was no canonical
     * link, and the sitemap Starlight bundles skipped every build with "The
     * Sitemap integration requires the `site` astro.config option".
     */
    site: "https://surge-synth-team.org",
    vite: { plugins: [tailwindcss()] },
    redirects: {
        ...Object.assign({}, ...products().map(({ slug }) => docRedirects(slug))),
        // The changelog moved under its product when content went product-first.
        "/ob-xf-changelog": "/ob-xf/changelog/",
    },
    integrations: [
        starlight({
            title: "Surge Synth Team Manuals",
            // Starlight defaults to /favicon.svg; this site ships an .ico.
            favicon: "/favicon.ico",
            routeMiddleware: "./src/starlightRouteData.ts",
            customCss: ["./src/layouts/starlight.css"],
            // Starlight shows H2-H3 by default. The manual's chapters were
            // sections of one page, so their structure runs a level deeper than
            // that: H2-H4 here is what H1-H3 was on the old single-page TOC.
            tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 4 },
            // Fonts are preloaded per product by the Head override, which can see
            // the route; this static list cannot.
            components: {
                Head: "./src/components/starlight/Head.astro",
                ThemeProvider: "./src/components/starlight/ThemeProvider.astro",
                ThemeSelect: "./src/components/starlight/ThemeSelect.astro",
                PageFrame: "./src/components/starlight/PageFrame.astro",
                Header: "./src/components/starlight/Header.astro",
                PageTitle: "./src/components/starlight/PageTitle.astro",
                Search: "./src/components/starlight/Search.astro",
                TableOfContents: "./src/components/starlight/TableOfContents.astro",
            },
            // Each page shows only the group it belongs to (src/starlightRouteData.ts),
            // so the order of the groups here does not matter.
            sidebar: [
                ...products().flatMap(({ slug, title }) => [
                    ...changelogGroups(slug, title),
                    ...manualGroups(slug, title),
                ]),
                {
                    label: "Surge XT VCV Modules Manual",
                    items: [
                        { label: "Getting Started", slug: "surge-xt/manual-rack/getting-started" },
                        { label: "Core Concepts", slug: "surge-xt/manual-rack/core-concepts" },
                        { label: "VCO Modules", slug: "surge-xt/manual-rack/vco" },
                        {
                            label: "VCF, Waveshaper and CXOR",
                            slug: "surge-xt/manual-rack/vcf-waveshaper",
                        },
                        { label: "Effect Modules", slug: "surge-xt/manual-rack/effects" },
                        { label: "Tuned Delays", slug: "surge-xt/manual-rack/tuned-delays" },
                        {
                            label: "Modulation and Envelopes",
                            slug: "surge-xt/manual-rack/modulation",
                        },
                        { label: "Mixer and Manipulators", slug: "surge-xt/manual-rack/mixer" },
                    ],
                },
                {
                    label: "Surge XT Microtuning Guide",
                    items: [
                        { label: "Introduction", slug: "surge-xt/microtuning-guide/introduction" },
                        { label: "Methods", slug: "surge-xt/microtuning-guide/methods" },
                        {
                            label: "Factory Tuning Library",
                            slug: "surge-xt/microtuning-guide/factory-library",
                        },
                        { label: "Tuning Editor", slug: "surge-xt/microtuning-guide/editor" },
                        {
                            label: "Microtonal Step Sequencing",
                            slug: "surge-xt/microtuning-guide/step-sequencing",
                        },
                        {
                            label: "Tuning Note CLAPs",
                            slug: "surge-xt/microtuning-guide/note-claps",
                        },
                    ],
                },
                {
                    /*
                     * Frozen content for a version that shipped and moved on.
                     * Collapsed for the same reason the nightly manual is: it
                     * should be reachable without crowding the current manual.
                     *
                     * Each page is named after the anchor it used to be, so the
                     * 5c shim can map 1.9's in-app help onto it - see
                     * scripts/anchor-map.mjs, which generates that table and
                     * fails if any of the 152 anchors stops resolving.
                     */
                    label: "Surge 1.9 Manual (archived)",
                    collapsed: true,
                    items: [
                        {
                            label: "Getting Started",
                            slug: "surge-xt/manual/archive/1.9/getting-started",
                        },
                        {
                            label: "Introduction to the User Interface",
                            slug: "surge-xt/manual/archive/1.9/introduction-to-the-user-interface",
                        },
                        {
                            label: "Patch/Global Section",
                            slug: "surge-xt/manual/archive/1.9/patchglobal-section",
                        },
                        {
                            label: "Scene Controls Section",
                            slug: "surge-xt/manual/archive/1.9/scene-controls-section",
                        },
                        {
                            label: "Modulation/Routing Section",
                            slug: "surge-xt/manual/archive/1.9/modulationrouting-section",
                        },
                        {
                            label: "FX Section",
                            slug: "surge-xt/manual/archive/1.9/fx-section",
                        },
                        {
                            label: "Menu Button",
                            slug: "surge-xt/manual/archive/1.9/menu-button",
                        },
                        {
                            label: "Technical Reference",
                            slug: "surge-xt/manual/archive/1.9/technical-reference",
                        },
                    ],
                },
            ],
        }),
        mdx(),
    ],
    markdown: {
        rehypePlugins: [rehypeMedium, rehypeKeys, rehypeOSCase],
        shikiConfig: {
            themes: {
                light: "dark-plus",
                dark: "light-plus",
            },
            wrap: true,
        },
    },
});
