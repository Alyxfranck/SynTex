import assert from "node:assert/strict";
import test from "node:test";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { activeOutlineId, loadPdfOutline } from "../src/lib/pdfOutline.ts";

function makePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /Outlines 5 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 9 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 9 0 R >>",
    "<< /Type /Outlines /First 6 0 R /Last 7 0 R /Count 3 >>",
    "<< /Title (First) /Parent 5 0 R /Next 7 0 R /Dest [3 0 R /Fit] /First 8 0 R /Last 8 0 R /Count 1 >>",
    "<< /Title (Second) /Parent 5 0 R /Prev 6 0 R /Dest [4 0 R /XYZ 0 100 null] >>",
    "<< /Title (Nested) /Parent 6 0 R /Dest [3 0 R /Fit] >>",
    "<< /Length 0 >>\nstream\n\nendstream",
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf));
}

test("reads nested PDF outlines and finds the active chapter", async () => {
  const task = getDocument({ data: makePdf() });
  try {
    const doc = await task.promise;
    const items = await loadPdfOutline(doc);
    assert.deepEqual(items.map((item) => [item.title, item.page]), [["First", 1], ["Second", 2]]);
    assert.deepEqual(items[0].children.map((item) => [item.title, item.page]), [["Nested", 1]]);
    assert.equal(activeOutlineId(items, 1), items[0].children[0].id);
    assert.equal(activeOutlineId(items, 2), items[1].id);
    assert.equal(activeOutlineId(items, 0), null);
  } finally {
    await task.destroy();
  }
});

test("resolves named and numeric destinations and retains external links", async () => {
  const node = (title, dest, url = null) => ({ title, dest, url, items: [] });
  const doc = {
    numPages: 3,
    getOutline: async () => [node("Named", "chapter"), node("Numeric", [2, { name: "Fit" }]), node("Link", null, "https://example.com")],
    getDestination: async () => [{ num: 7, gen: 0 }, { name: "Fit" }],
    getPageIndex: async () => 1,
  };
  const items = await loadPdfOutline(doc);
  assert.deepEqual(items.map((item) => item.page), [2, 3, null]);
  assert.equal(items[0].destination, "chapter");
  assert.equal(items[2].url, "https://example.com");
  assert.equal(activeOutlineId(items, 3), items[1].id);
});

test("handles missing outlines and reports invalid destinations and outline errors", async (t) => {
  const doc = {
    numPages: 1,
    getOutline: async () => null,
    getDestination: async () => null,
    getPageIndex: async () => 0,
  };
  assert.deepEqual(await loadPdfOutline(doc), []);
  const warning = t.mock.method(console, "warn", () => {});
  doc.getOutline = async () => [{ title: "Bad", dest: "missing", url: null, items: [] }];
  const [item] = await loadPdfOutline(doc);
  assert.equal(item.page, null);
  assert.equal(warning.mock.callCount(), 1);
  doc.getOutline = async () => { throw new Error("Broken outline"); };
  await assert.rejects(loadPdfOutline(doc), /Broken outline/);
});
