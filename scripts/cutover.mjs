/*
 * Publishes the nightly docs of any product whose stable release has moved on.
 *
 *   node scripts/cutover.mjs [--dry-run] [--date YYYY-MM-DD]
 *
 * Run by receive-web-notification.yaml after a *-build-stable.json lands, and
 * safe to run any time: anything already promoted is left as it is. --date
 * stamps a release date other than today's (UTC).
 *
 * For each src/content/generated/*-build-stable.json, against the product its
 * `name` field names:
 *
 * - changelog/nightlies.mdx becomes changelog/<version>.mdx, published, and a
 *   fresh nightlies.mdx is written from scripts/nightlies.template.
 * - manual-nightly/ is copied over manual/, keeping manual/archive/.
 *
 * Each happens only if the draft says it documents that release: the notes'
 * `version` field, or manual-nightly/version.json's documentsVersion, must
 * match the release as far as it goes, so "1.4.x" and "1.4 nightlies" cover
 * 1.4.2 and "1.4.0" covers only 1.4.0. A hotfix shipped from a branch while
 * the drafts describe the next minor version therefore promotes nothing.
 */

import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";

const PRODUCTS = "src/content/products";
const GENERATED = "src/content/generated";
const TEMPLATE = "scripts/nightlies.template";
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const today = args.includes("--date")
    ? args[args.indexOf("--date") + 1]
    : new Date().toISOString().slice(0, 10);

if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? "")) throw new Error(`bad --date: ${today}`);

const read = (path) => readFileSync(path, "utf8");
const write = (path, text) => dryRun || writeFileSync(path, text);
const log = (product, message) => console.log(`${product}: ${message}`);

/** The leading numeric components: "v1.4.x" and "1.4 nightlies" both give [1, 4]. */
const numbers = (version) =>
    /^v?(\d+(?:\.\d+)*)/.exec(String(version).trim())?.[1]?.split(".").map(Number) ?? [];

const covers = (declared, released) => {
    const d = numbers(declared);
    const r = numbers(released);

    return d.length > 0 && d.every((n, i) => n === r[i]);
};

/* Frontmatter is edited line by line rather than parsed and re-emitted, so a
   promoted page keeps its own quoting, indentation and key order. */

function splitPage(text) {
    const lines = text.split(/\r?\n/);
    const end = lines.indexOf("---", 1);

    if (lines[0] !== "---" || end < 0) throw new Error("no frontmatter");

    return {
        eol: text.includes("\r\n") ? "\r\n" : "\n",
        front: lines.slice(1, end),
        body: lines.slice(end + 1),
    };
}

const joinPage = ({ eol, front, body }) => ["---", ...front, "---", ...body].join(eol);

/** `nested` selects a key under `sidebar:` rather than a top-level one. */
const keyPattern = (key, nested) => new RegExp(`^(${nested ? "\\s+" : ""})${key}:(.*)$`);

const field = (front, key, nested = false) =>
    front
        .map((line) => keyPattern(key, nested).exec(line)?.[2])
        .find((value) => value !== undefined)
        ?.trim()
        .replace(/^['"]|['"]$/g, "");

function setField(front, key, value, nested = false) {
    const pattern = keyPattern(key, nested);
    const at = front.findIndex((line) => pattern.test(line));

    if (at < 0) return [...front, `${key}: ${value}`];

    return front.map((line, i) => (i === at ? line.replace(pattern, `$1${key}: ${value}`) : line));
}

const dropField = (front, key, nested = false) =>
    front.filter((line) => !keyPattern(key, nested).test(line));

/** Orders of the published notes; the lowest is the newest release. */
function publishedOrders(directory) {
    return readdirSync(directory)
        .filter((name) => /\.mdx?$/.test(name) && name !== "nightlies.mdx")
        .map((name) => splitPage(read(join(directory, name))).front)
        .filter((front) => field(front, "hidden", true) !== "true")
        .map((front) => Number(field(front, "order", true)))
        .filter(Number.isFinite);
}

function promoteNotes(product, title, version) {
    const directory = join(PRODUCTS, product, "changelog");
    const draftPath = join(directory, "nightlies.mdx");
    const releasePath = join(directory, `${version}.mdx`);

    if (!existsSync(draftPath) || existsSync(releasePath)) return;

    const draft = splitPage(read(draftPath));
    const declared = field(draft.front, "version");

    if (!covers(declared, version)) {
        log(product, `released ${version}, but nightlies.mdx is for ${declared}: notes left alone`);
        return;
    }

    const orders = publishedOrders(directory);
    const order = orders.length
        ? Math.min(...orders) - 1
        : Number(field(draft.front, "order", true));
    const [year, month, day] = today.split("-").map(Number);

    let front = draft.front;
    front = setField(front, "title", `${title} ${version}`);
    front = setField(front, "version", `"${version}"`);
    front = setField(front, "label", `${version} - ${MONTHS[month - 1]} ${day}, ${year}`, true);
    front = setField(front, "order", order, true);
    front = dropField(front, "hidden", true);
    front = dropField(front, "nightly");
    front = setField(front, "date", today);

    const [major, minor] = numbers(version);
    const fresh = read(TEMPLATE)
        .replaceAll("{{product}}", title)
        .replaceAll("{{version}}", `${major}.${minor}.x`)
        .replaceAll("{{order}}", String(order - 1));

    write(releasePath, joinPage({ ...draft, front }));
    write(draftPath, fresh);
    log(
        product,
        `published nightlies.mdx as ${version}.mdx; new nightlies.mdx for ${major}.${minor}.x`,
    );
}

/** Copies a manual tree, pointing its links at the folder they now live in. */
function copyManual(from, to, product) {
    const nightlyLinks = new RegExp(`/${product}/manual-nightly(?![\\w-])`, "g");

    if (!dryRun) mkdirSync(to, { recursive: true });

    for (const entry of readdirSync(from, { withFileTypes: true })) {
        const source = join(from, entry.name);
        const target = join(to, entry.name);

        if (entry.isDirectory()) copyManual(source, target, product);
        else if (/\.mdx?$/.test(entry.name))
            write(target, read(source).replace(nightlyLinks, `/${product}/manual`));
        else dryRun || writeFileSync(target, readFileSync(source));
    }
}

function promoteManual(product, version) {
    const nightly = join(PRODUCTS, product, "manual-nightly");
    const stable = join(PRODUCTS, product, "manual");
    const versionOf = (directory) => {
        const path = join(directory, "version.json");

        return existsSync(path) ? JSON.parse(read(path)).documentsVersion : undefined;
    };

    const declared = versionOf(nightly);
    const [major, minor] = numbers(version);
    const documents = `${major}.${minor}`;

    if (!existsSync(nightly) || versionOf(stable) === documents) return;

    if (!covers(declared, version)) {
        log(
            product,
            `released ${version}, but manual-nightly is for ${declared ?? "no stated version"}: manual left alone`,
        );
        return;
    }

    // archive/ holds frozen manuals of older versions, which the nightly one never has.
    if (existsSync(stable) && !dryRun) {
        for (const name of readdirSync(stable)) {
            if (name !== "archive") rmSync(join(stable, name), { recursive: true });
        }
    }

    copyManual(nightly, stable, product);
    write(join(stable, "version.json"), `{ "documentsVersion": "${documents}" }\n`);
    log(product, `copied manual-nightly over manual, now documenting ${documents}`);

    return true;
}

const promotedManuals = [];

for (const name of readdirSync(GENERATED).filter((file) => file.endsWith("-build-stable.json"))) {
    const build = JSON.parse(read(join(GENERATED, name)));
    const product = build.name;
    const meta = join(PRODUCTS, product ?? "", "meta.json");
    const version = /^v?(\d+(?:\.\d+)+)$/.exec(build.version ?? "")?.[1];

    if (!product || !existsSync(meta)) {
        log(name, `names no product folder (${product}), skipped`);
        continue;
    }

    if (!version) {
        log(product, `stable version "${build.version}" is not a release number, skipped`);
        continue;
    }

    promoteNotes(product, JSON.parse(read(meta)).title, version);

    if (promoteManual(product, version)) promotedManuals.push(product);
}

if (dryRun) console.log("(dry run: nothing written)");
// receive-web-notification.yaml rebuilds these manuals' PDFs once the promotion is pushed.
else if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `manuals=${promotedManuals.join(" ")}\n`);
