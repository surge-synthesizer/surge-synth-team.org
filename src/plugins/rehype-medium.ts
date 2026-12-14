/*
 * Manual content for one medium only.
 *
 *     <webonly>...</webonly>   shown on the site, left out of the PDF
 *     <pdfonly>...</pdfonly>   left out of the site, shown in the PDF
 *
 * Leave a blank line inside each tag so MDX reads the contents as markdown.
 * scripts/build-manual-pdf.py does the reverse for the PDF.
 */

type Node = { type: string; [key: string]: any };

function tag(node: Node): string | null {
    if (node.type === "element") {
        return node.tagName;
    }

    if (node.type === "mdxJsxTextElement" || node.type === "mdxJsxFlowElement") {
        return node.name;
    }

    return null;
}

function walk(node: Node) {
    const kids: Node[] | undefined = node.children;

    if (!kids) {
        return;
    }

    node.children = kids.flatMap((child) => {
        const name = tag(child);

        if (name === "pdfonly") {
            return [];
        }

        walk(child);

        return name === "webonly" ? child.children : [child];
    });
}

export default function rehypeMedium() {
    return (tree: Node) => walk(tree);
}
