#!/usr/bin/env python3
"""Convert an MDX manual under src/content/docs to a single PDF via pandoc."""

import argparse
import html
import json
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).parent.parent
SITE = "https://surge-synth-team.org"
AUTHOR = "Surge Synth Team"
FONTS = Path(__file__).parent / "fonts"
PREAMBLE = Path(__file__).parent / "manual-pdf-preamble.tex"
FILTER = Path(__file__).parent / "manual-pdf.lua"
# arrows through misc symbols: no product face has them, and xetex has no fallback
SYMBOLS = re.compile("[←-⯿]")


@dataclass(frozen=True)
class Manual:
    slug: str
    title: str
    # the product face from src/layouts/tokens.css, as a file prefix in scripts/fonts
    font: str
    # the product's --weight-body and --weight-heading, as font file suffixes
    body: str = "Light"
    heading: str = "SemiBold"
    exclude: tuple[str, ...] = field(default=())

    @property
    def source_dir(self) -> Path:
        return ROOT / "src/content/products" / self.slug / "manual"

    @property
    def image_dir(self) -> Path:
        return self.source_dir / "images"

    @property
    def output(self) -> Path:
        return ROOT / "public" / f"{self.slug}-manual.pdf"

    @property
    def sources(self) -> list[Path]:
        """Everything whose content ends up inside the PDF."""
        return [d for d in (self.source_dir, self.image_dir) if d.is_dir()]

    @property
    def skipped(self) -> tuple[Path, ...]:
        """Older manuals kept under manual/, which the PDF leaves out."""
        return (self.source_dir / "archive",)

    @property
    def fix_command(self) -> str:
        return f"python3 scripts/build-manual-pdf.py {self.slug}"


MANUALS = {
    m.slug: m
    for m in (
        Manual("ob-xf", "OB-Xf Manual", "Saira"),
        Manual("spectrumworx", "SpectrumWorx Manual", "Rubik"),
        Manual("surge-xt", "Surge XT Manual", "Lato", body="Regular", heading="Bold"),
    )
}


def parse_frontmatter(text: str) -> tuple[dict, str]:
    """Extract YAML frontmatter and return (meta, body)."""
    if not text.startswith("---"):
        return {}, text
    end = text.index("\n---", 3)
    fm_text = text[4:end]
    body = text[end + 4:].lstrip("\n")
    meta: dict = {}
    key = None
    for line in fm_text.splitlines():
        if m := re.match(r"^(\w[\w-]*):\s*(.*)", line):
            key = m.group(1)
            meta[key] = m.group(2).strip()
        elif m2 := re.match(r"^\s+(\w[\w-]*):\s*(.*)", line):
            meta[f"{key}.{m2.group(1)}"] = m2.group(2).strip()
    return meta, body


def windows_case(label: str) -> str:
    """toOSCase() for WINDOWS, as ported in src/plugins/rehype-oscase.ts."""
    s = list(label)
    for i in range(1, len(s) - 1):
        nxt = s[i + 1]
        if not ("A" <= s[i] <= "Z" and ("A" <= nxt <= "Z" or not re.match(r"[A-Za-z]", nxt))):
            s[i] = s[i].lower()
    return "".join(s)


def oscase(match: re.Match[str]) -> str:
    """A PDF has no reader OS, so a menu label shows in Title Case unless pinned to Windows."""
    attrs, label = match.group(1) or "", match.group(2).strip()
    if re.search(r'\bos="windows"', attrs):
        win = re.search(r'\bwin="([^"]*)"', attrs)
        label = win.group(1) if win else windows_case(label)
    return f"**{label}**"


def inline_jsx_consts(body: str) -> str:
    """Replace `{name}` with the text of a multi-line `export const name = (...);`."""
    consts = {}

    def take(match: re.Match[str]) -> str:
        text = re.sub(r"<[^>]*>", "", match.group(2), flags=re.DOTALL)
        consts[match.group(1)] = html.unescape("".join(text.split()))
        return ""

    body = re.sub(r"^export const (\w+) = \(\n(.*?)\n\);\s*$", take, body,
                  flags=re.MULTILINE | re.DOTALL)
    for name, text in consts.items():
        body = body.replace(f"{{{name}}}", text)
    return body


def clean_mdx(body: str) -> str:
    """Strip MDX-specific syntax that pandoc can't handle."""
    body = inline_jsx_consts(body)
    # src/plugins/rehype-medium.ts does the reverse for the site
    body = re.sub(r"<webonly>.*?</webonly>", "", body, flags=re.DOTALL)
    body = re.sub(r"</?pdfonly>", "", body)
    body = re.sub(r"<oscase(\s[^>]*)?>(.*?)</oscase>", oscase, body)
    # pandoc's LaTeX writer drops raw HTML, and with it the anchors links point at.
    # One inside a heading is lost even as a span, so it goes just before it.
    anchor = r'<a (?:name|id)="([^"]+)"></a>'
    body = re.sub(rf"^(#+ +){anchor}", r"[]{#\2}\n\n\1", body, flags=re.MULTILINE)
    body = re.sub(anchor, r"[]{#\1}", body)
    # Remove JSX block comments: {/* ... */} (possibly multiline)
    body = re.sub(r"\{/\*.*?\*/\}", "", body, flags=re.DOTALL)
    # Remove any remaining bare JSX expressions on their own line: {expression}
    body = re.sub(r"^\{[^}\n]*\}\s*$", "", body, flags=re.MULTILINE)
    # Remove import/export statements
    body = re.sub(r"^(?:import|export)\s+.*$", "", body, flags=re.MULTILINE)
    return body


def resolve_targets(body: str, source: Path) -> str:
    """Make link and image targets work from the temp file pandoc actually reads."""

    def fix(match: re.Match[str]) -> str:
        bang, label, target = match.group(1), match.group(2), match.group(3).strip()
        if target.startswith("/"):
            # site-absolute: no such path in a PDF, so point at the live site
            return f"{bang}[{label}]({SITE}{target})"
        if bang and not re.match(r"^[a-z]+:", target):
            # empty alt keeps the caption but drops \includegraphics[alt=],
            # whose key graphicx only learned in 2022
            return f"{bang}[{label}]({(source.parent / target).resolve()}){{alt=\"\"}}"
        return match.group(0)

    return re.sub(r"(!?)\[([^\]]*)\]\(([^)]+)\)", fix, body)


def collect_pages(manual: Manual) -> list[tuple[int, str, str]]:
    """Return list of (order, title, markdown_body) sorted by order."""
    pages = []
    for mdx_file in manual.source_dir.glob("*.mdx"):
        if mdx_file.stem in manual.exclude:
            continue
        text = mdx_file.read_text(encoding="utf-8")
        meta, body = parse_frontmatter(text)
        order = int(meta.get("sidebar.order", 999))
        title = meta.get("title", mdx_file.stem).strip('"')
        body = resolve_targets(clean_mdx(body), mdx_file)
        pages.append((order, title, body))
    pages.sort(key=lambda p: p[0])
    return pages


def build_combined_markdown(pages: list[tuple[int, str, str]]) -> str:
    chunks = [f"# {title}\n\n{body.strip()}" for _order, title, body in pages]
    # A page's title is a heading only in the PDF, so an anchor on the page may
    # repeat the id pandoc gives it, as "installing-or-building-surge-xt" does.
    chapters = {
        re.sub(r"\s+", "-", re.sub(r"[^\w\s.-]", "", title).strip().lower())
        for _order, title, _body in pages
    }
    return re.sub(
        r"\[\]\{#([^}]+)\}",
        lambda m: "" if m.group(1) in chapters else m.group(0),
        "\n\n".join(chunks),
    )


def font_args(kind: str, family: str, upright: str, bold: str) -> list[str]:
    """fontspec loads these by file name, so nothing has to be installed."""
    italic = "Italic" if upright == "Regular" else f"{upright}Italic"
    options = [
        f"Path={FONTS}/",
        "Extension=.ttf",
        f"BoldFont={family}-{bold}",
        f"ItalicFont={family}-{italic}",
        f"BoldItalicFont={family}-{bold}Italic",
    ]
    args = ["-V", f"{kind}font={family}-{upright}"]
    for option in options:
        args += ["-V", f"{kind}fontoptions={option}"]
    return args


def symbol_fallback(markdown: str) -> str:
    chars = sorted(set(SYMBOLS.findall(markdown)))
    if not chars:
        return ""
    lines = [
        r"\usepackage{newunicodechar}",
        rf"\newfontfamily\symbolfallback{{DejaVuSans-Symbols}}[Path={FONTS}/,Extension=.ttf]",
        # \char, not the character itself, which is now active and would recurse
        *(rf'\newunicodechar{{{c}}}{{{{\symbolfallback\char"{ord(c):X}}}}}' for c in chars),
    ]
    return "\n".join(lines) + "\n"


def build(manual: Manual) -> None:
    pages = collect_pages(manual)
    if not pages:
        sys.exit(f"No .mdx files found in {manual.source_dir}")

    markdown = build_combined_markdown(pages)
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "manual.md"
        source.write_text(markdown, encoding="utf-8")
        header = Path(tmp) / "header.tex"
        header.write_text(
            PREAMBLE.read_text(encoding="utf-8") + symbol_fallback(markdown),
            encoding="utf-8",
        )

        cmd = [
            "pandoc",
            str(source),
            "--from=markdown",
            "--to=pdf",
            f"--output={manual.output}",
            f"--metadata=title:{manual.title}",
            f"--metadata=author:{AUTHOR}",
            "--pdf-engine=xelatex",
            # each page a chapter, so it starts a fresh page and #### is not run-in
            "--top-level-division=chapter",
            "-V", "documentclass=report",
            "--toc",
            "--toc-depth=2",
            "-V", "geometry:margin=25mm",
            "-V", "fontsize=11pt",
            # the site's --weight-body and --weight-heading
            *font_args("main", manual.font, manual.body, manual.heading),
            *font_args("mono", "IBMPlexMono", "Regular", "SemiBold"),
            f"--include-in-header={header}",
            f"--lua-filter={FILTER}",
        ]

        print(f"Building {manual.output.name} from {len(pages)} pages...")
        result = subprocess.run(cmd, capture_output=True, text=True)

    if result.returncode != 0:
        print("pandoc stderr:", result.stderr, file=sys.stderr)
        sys.exit(result.returncode)

    # a glyph the face lacks prints as nothing, so surface it
    if result.stderr.strip():
        print(result.stderr, file=sys.stderr)

    print(f"Done: {manual.output}")


def git(*args: str) -> str:
    result = subprocess.run(
        ["git", *args], cwd=ROOT, capture_output=True, text=True, check=False
    )
    return result.stdout.strip() if result.returncode == 0 else ""


def last_commit_date(paths: list[Path], skip: tuple[Path, ...] = ()) -> datetime | None:
    """When any of these paths, less those under skip, was last committed, or None if never."""
    if not paths:
        return None
    rel = [str(p.relative_to(ROOT)) for p in paths]
    rel += [f":(exclude){p.relative_to(ROOT).as_posix()}" for p in skip]
    stamp = git("log", "-1", "--format=%cI", "--", *rel)
    return datetime.fromisoformat(stamp) if stamp else None


def stamp(when: datetime | None) -> str | None:
    # minutes, not just the date: two commits a minute apart on the same day
    # is exactly the confusing case
    return when.strftime("%Y-%m-%d %H:%M") if when else None


def check(manual: Manual) -> dict:
    """Is the committed PDF older than the manual it was built from?"""
    pdf = last_commit_date([manual.output])
    source = last_commit_date(manual.sources, manual.skipped)
    stale = pdf is None or (source is not None and source > pdf)
    return {
        "slug": manual.slug,
        "title": manual.title,
        "pdf": manual.output.relative_to(ROOT).as_posix(),
        "pdf_committed": stamp(pdf),
        "source_committed": stamp(source),
        "stale": stale,
        "fix": manual.fix_command,
    }


def run_checks(manuals: list[Manual], out: str | None) -> int:
    # git log on a shallow clone sees one commit and would call everything
    # stale; CI must check out with fetch-depth: 0
    if git("rev-parse", "--is-shallow-repository") == "true":
        print(
            "Shallow clone: commit dates are not available, skipping the check.",
            file=sys.stderr,
        )
        if out:
            Path(out).write_text(json.dumps([]), encoding="utf-8")
        return 0

    results = [check(m) for m in manuals]
    for r in results:
        state = "STALE" if r["stale"] else "ok"
        print(
            f"{state:5} {r['slug']}: manual {r['source_committed']}, "
            f"pdf {r['pdf_committed'] or 'never committed'}"
        )

    if out:
        Path(out).write_text(json.dumps(results), encoding="utf-8")

    return 1 if any(r["stale"] for r in results) else 0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "manual",
        nargs="?",
        default="all",
        choices=["all", *MANUALS],
        help="which manual to act on (default: all)",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="report whether each PDF predates its manual instead of building; "
             "exits 1 if any is stale",
    )
    parser.add_argument(
        "--json",
        metavar="FILE",
        help="with --check, write the verdict for surge_report.py to read",
    )
    parser.add_argument(
        "--list",
        action="store_true",
        help="print the slug of each manual that has a PDF, one per line, and exit",
    )
    args = parser.parse_args()

    if args.list:
        print("\n".join(MANUALS))
        return

    targets = list(MANUALS.values()) if args.manual == "all" else [MANUALS[args.manual]]

    if args.check:
        sys.exit(run_checks(targets, args.json))

    for manual in targets:
        build(manual)


if __name__ == "__main__":
    main()
