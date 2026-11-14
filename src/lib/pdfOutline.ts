import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PdfOutlineItem } from "../core/types";

type OutlineNode = {
  title: string;
  dest: string | unknown[] | null;
  url: string | null;
  items: OutlineNode[];
};

type OutlineDocument = Pick<PDFDocumentProxy, "getOutline" | "getDestination" | "getPageIndex" | "numPages">;

async function destinationPage(doc: OutlineDocument, destination: string | unknown[] | null): Promise<number | null> {
  if (!destination) return null;
  try {
    const resolved = typeof destination === "string" ? await doc.getDestination(destination) : destination;
    const reference: unknown = resolved?.[0];
    let index: number;
    if (typeof reference === "number") {
      index = reference;
    } else if (
      reference && typeof reference === "object" &&
      "num" in reference && typeof reference.num === "number" &&
      "gen" in reference && typeof reference.gen === "number"
    ) {
      index = await doc.getPageIndex({ num: reference.num, gen: reference.gen });
    } else {
      throw new Error("Invalid PDF outline destination");
    }
    if (!Number.isInteger(index) || index < 0 || index >= doc.numPages) {
      throw new Error("PDF outline destination is outside the document");
    }
    return index + 1;
  } catch (error) {
    console.warn("Could not resolve PDF bookmark destination:", error);
    return null;
  }
}

export async function loadPdfOutline(doc: OutlineDocument): Promise<PdfOutlineItem[]> {
  const outline: OutlineNode[] | null = await doc.getOutline();

  async function convert(nodes: OutlineNode[], prefix: string): Promise<PdfOutlineItem[]> {
    return Promise.all(nodes.map(async (node, index) => {
      const id = `${prefix}${index}`;
      const [page, children] = await Promise.all([
        destinationPage(doc, node.dest),
        convert(node.items, `${id}.`),
      ]);
      return { id, title: node.title, page, destination: node.dest, url: node.url, children };
    }));
  }

  return convert(outline ?? [], "");
}

export function activeOutlineId(items: PdfOutlineItem[], currentPage: number): string | null {
  let activeId: string | null = null;
  let activePage = 0;
  function visit(nodes: PdfOutlineItem[]) {
    for (const node of nodes) {
      if (node.page !== null && node.page <= currentPage && node.page >= activePage) {
        activeId = node.id;
        activePage = node.page;
      }
      visit(node.children);
    }
  }
  visit(items);
  return activeId;
}
