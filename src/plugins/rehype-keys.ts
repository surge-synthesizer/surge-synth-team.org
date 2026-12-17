/*
 * Keyboard shortcuts in manual prose, written once and shown in the reader's
 * platform convention.
 *
 *     <kbd>Ctrl+Shift+F</kbd>
 *
 * renders as Ctrl+Shift+F on Windows and Linux, and as ⇧⌘F on macOS. Both forms
 * are emitted; SwapRootState marks a Mac reader with data-os="mac" before first
 * paint and platform.css shows the matching one, so there is no flash and no
 * script is needed to read the page. Without that attribute, the PC form shows.
 *
 * Ctrl means the platform's primary modifier (Command on macOS), matching how
 * Surge itself treats Ctrl/Cmd. Write Control for a literal ⌃ on macOS, and a
 * mac="..." attribute when the macOS shortcut is a different combination.
 *
 * Keys are joined by a + with no spaces around it. A key that is itself a plus
 * is written after a space or last: <kbd>Shift+Num +</kbd>, <kbd>Ctrl++</kbd>.
 *
 * A <kbd> whose content is anything other than plain text is left alone.
 */

type Node = { type: string; [key: string]: any };

type Modifier = { pc: string; mac: string; name: string; order: number };

// Apple orders modifiers Control, Option, Shift, Command.
const CONTROL: Modifier = { pc: "Ctrl", mac: "⌃", name: "Control", order: 0 };
const ALT: Modifier = { pc: "Alt", mac: "⌥", name: "Option", order: 1 };
const SHIFT: Modifier = { pc: "Shift", mac: "⇧", name: "Shift", order: 2 };
const MOD: Modifier = { pc: "Ctrl", mac: "⌘", name: "Command", order: 3 };

const MODIFIERS: Record<string, Modifier> = {
    ctrl: MOD,
    "ctrl/cmd": MOD,
    "ctrl/command": MOD,
    cmd: MOD,
    command: MOD,
    alt: ALT,
    "alt/opt": ALT,
    "alt/option": ALT,
    opt: ALT,
    option: ALT,
    shift: SHIFT,
    control: CONTROL,
};

const text = (value: string): Node => ({ type: "text", value });

const el = (tagName: string, properties: Record<string, unknown>, children: Node[]): Node => ({
    type: "element",
    tagName,
    properties,
    children,
});

// Screen readers skip punctuation at their default verbosity, so these get a word.
const PUNCTUATION: Record<string, string> = {
    ".": "Period",
    ",": "Comma",
    "/": "Slash",
    "\\": "Backslash",
    ";": "Semicolon",
    "'": "Apostrophe",
    "`": "Grave",
    "[": "Left Bracket",
    "]": "Right Bracket",
    "=": "Equals",
    "-": "Minus",
    "+": "Plus",
};

// The symbol alone means nothing to a screen reader, so the word rides along.
const namedKey = (symbol: string, name: string) =>
    el("kbd", { title: name }, [
        el("span", { ariaHidden: "true" }, [text(symbol)]),
        el("span", { className: ["sr-only"] }, [text(name)]),
    ]);

// Written as words in the source, drawn as the arrows printed on the keys.
const ARROWS: Record<string, [string, string]> = {
    Up: ["↑", "Up Arrow"],
    Down: ["↓", "Down Arrow"],
    Left: ["←", "Left Arrow"],
    Right: ["→", "Right Arrow"],
};

const key = (label: string) => {
    const arrow = ARROWS[label];

    if (arrow) {
        return namedKey(...arrow);
    }

    const name = PUNCTUATION[label];

    return name ? namedKey(label, name) : el("kbd", {}, [text(label)]);
};

const macKey = (m: Modifier) => namedKey(m.mac, m.name);

const joinWithPlus = (keys: Node[]) => keys.flatMap((k, i) => (i ? [text("+"), k] : [k]));

// Only a + with no space on either side joins keys, so a + after a space or at
// the end is part of a key's name: Shift+Num + is Shift and Num +, Ctrl++ is Ctrl and +.
const split = (source: string) =>
    source
        .split(/(?<=\S)\+(?=\S)/)
        .map((t) => t.trim())
        .filter(Boolean);

const modifiersOf = (tokens: string[]) => tokens.map((t) => MODIFIERS[t.toLowerCase()]);

function macForm(tokens: string[]) {
    const mods = modifiersOf(tokens);
    const macMods = mods.filter((m): m is Modifier => !!m).sort((a, b) => a.order - b.order);
    const macRest = tokens.filter((_, i) => !mods[i]).map(key);

    return [...macMods.map(macKey), ...macRest];
}

// macSource is for the rare shortcut that differs on macOS by more than its
// modifiers, such as Redo: <kbd mac="Shift+Cmd+Z">Ctrl+Y</kbd>. os="pc" or
// os="mac" pins one form for every reader, for text that names both platforms.
function render(source: string, macSource: string | null, os: string | null): Node | null {
    const tokens = split(source);

    if (tokens.length === 0) {
        return null;
    }

    const mods = modifiersOf(tokens);

    if (!mods.some(Boolean) && macSource === null) {
        return el("kbd", { className: ["keys"] }, joinWithPlus(tokens.map(key)));
    }

    const pc = joinWithPlus(tokens.map((t, i) => key(mods[i]?.pc ?? t)));
    const mac = macForm(macSource === null ? tokens : split(macSource));

    if (os === "pc" || os === "mac") {
        return el("kbd", { className: ["keys"] }, os === "pc" ? pc : mac);
    }

    return el("kbd", { className: ["keys"] }, [
        el("span", { className: ["keys-pc"] }, pc),
        el("span", { className: ["keys-mac"], dataPagefindIgnore: "" }, mac),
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

function isKbd(node: Node) {
    return (
        (node.type === "element" && node.tagName === "kbd") ||
        (node.type === "mdxJsxTextElement" && node.name === "kbd")
    );
}

function walk(node: Node) {
    const kids: Node[] | undefined = node.children;

    if (!kids) {
        return;
    }

    kids.forEach((child, i) => {
        if (!isKbd(child)) {
            walk(child);
            return;
        }

        const source = plainText(child);
        const out = source === null ? null : render(source.trim(), attribute(child, "mac"), attribute(child, "os"));

        if (out) {
            kids[i] = out;
        }
    });
}

export default function rehypeKeys() {
    return (tree: Node) => walk(tree);
}
