// Extracts readable text from a PDF in the browser with pdf.js, keeping line breaks.
import * as pdfjs from "../vendor/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;

export async function pdfToText(arrayBuffer) {
  const doc = await pdfjs.getDocument({ data: arrayBuffer, isEvalSupported: false, enableXfa: false }).promise;
  const pages = [];
  const links = new Set();
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    // Hyperlinks (e.g. "LinkedIn" or "GitHub" text) aren't in the text layer, so collect their URLs.
    for (const a of await page.getAnnotations()) if (a.subtype === "Link" && a.url) links.add(a.url);
    // Group text items into lines by their vertical position.
    const lines = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const y = Math.round(item.transform[5]);
      const x = item.transform[4];
      let line = lines.find((l) => Math.abs(l.y - y) <= 2);
      if (!line) lines.push((line = { y, parts: [] }));
      line.parts.push({ x, str: item.str, w: item.width });
    }
    lines.sort((a, b) => b.y - a.y);
    const text = lines
      .map((l) => {
        l.parts.sort((a, b) => a.x - b.x);
        let out = "";
        let lastEnd = null;
        for (const part of l.parts) {
          if (lastEnd !== null && part.x - lastEnd > 12) out += "   ";
          else if (lastEnd !== null && part.x - lastEnd > 1 && !out.endsWith(" ") && !part.str.startsWith(" ")) out += " ";
          out += part.str;
          lastEnd = part.x + part.w;
        }
        return out.replace(/\s+$/, "");
      })
      .filter((s) => s.trim())
      .join("\n");
    pages.push(text);
  }
  const linkText = links.size ? `\n\nLinks in this document: ${[...links].join(" , ")}` : "";
  return pages.join("\n\n") + linkText;
}
