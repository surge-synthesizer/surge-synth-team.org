/*
 * Menu and dialog labels in manual prose, shown with the capitalization the
 * reader's copy of the plugin uses.
 *
 *     <oscase>Retain Patch Search Results After Loading Via Click</oscase>
 *
 * is written in Title Case, as the source string reads and as macOS and Linux
 * show it. On Windows, Surge XT and OB-Xf pass labels through toOSCase(), which
 * this file reimplements, so a Windows reader sees "Retain patch search results
 * after loading via click". Both forms are emitted, as with <kbd>; ThemeProvider
 * marks a Windows reader with data-os="windows" and starlight.css shows the
 * matching one. Without that attribute, the Title Case form shows.
 *
 * Only wrap labels the product's source passes through toOSCase(). Where it
 * concatenates several calls, or keeps part of a label out of the call, give
 * the exact Windows text with win="...". os="windows" or os="mac" pins one form.
 * The label renders bold, so it replaces **...**, not nests inside it.
 */

type Node = { type: string; [key: string]: any };

const isUpper = (c: string | undefined) => !!c && c >= "A" && c <= "Z";
const isAlpha = (c: string | undefined) => !!c && /[A-Za-z]/.test(c);

// A port of Surge::GUI::toOSCase and sst::plugininfra::misc_platform::toOSCase
// for WINDOWS. It never touches the first or the last character, and keeps a
// capital that is followed by another capital or by a non-letter, which is
// what preserves acronyms like MIDI and single letters like Scene A.
export function toWindowsCase(label: string) {
    const s = label.split("");

    for (let i = 1; i < s.length - 1; ++i) {
        if (!(isUpper(s[i]) && (isUpper(s[i + 1]) || !isAlpha(s[i + 1])))) {
            s[i] = s[i]!.toLowerCase();
        }
    }

    return s.join("");
}

const text = (value: string): Node => ({ type: "text", value });

const el = (tagName: string, properties: Record<string, unknown>, children: Node[]): Node => ({
    type: "element",
    tagName,
    properties,
    children,
});

function render(title: string, winOverride: string | null, os: string | null): Node {
    const win = winOverride ?? toWindowsCase(title);

    if (os === "windows") {
        return el("strong", { className: ["oscase"] }, [text(win)]);
    }

    if (os === "mac" || os === "linux" || win === title) {
        return el("strong", { className: ["oscase"] }, [text(title)]);
    }

    return el("strong", { className: ["oscase"] }, [
        el("span", { className: ["oscase-title"] }, [text(title)]),
        el("span", { className: ["oscase-win"], dataPagefindIgnore: "" }, [text(win)]),
    ]);
}

function attribute(node: Node, name: string): string | null {
    if (node.type === "element") {
        const value = node.properties?.[name];

        return typeof value === "string" ? value : null;
    }

    const attr = (node.attributes ?? []).find((a: Node) => a.name === name);

    return typeof attr?.value === "string" ? attr.value : null;
}

function plainText(node: Node): string | null {
    const kids: Node[] = node.children ?? [];
    const only = kids.length === 1 ? kids[0] : undefined;

    return only?.type === "text" ? only.value : null;
}

function isOSCase(node: Node) {
    return (
        (node.type === "element" && node.tagName === "oscase") ||
        ((node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") && node.name === "oscase")
    );
}

function walk(node: Node) {
    const kids: Node[] | undefined = node.children;

    if (!kids) {
        return;
    }

    kids.forEach((child, i) => {
        if (!isOSCase(child)) {
            walk(child);
            return;
        }

        const label = plainText(child);

        if (label !== null) {
            kids[i] = render(label.trim(), attribute(child, "win"), attribute(child, "os"));
        }
    });
}

export default function rehypeOSCase() {
    return (tree: Node) => walk(tree);
}
