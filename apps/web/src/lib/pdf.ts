export type PdfPage = {
  jpeg: Uint8Array;
  pxW: number;
  pxH: number;
  links: { x: number; y: number; w: number; h: number; href: string; label: string }[];
};

export function makePdf(pages: PdfPage[], cardW: number, cardH: number, title: string, lang: "ar" | "en"): Uint8Array {
  const ptPerCssPx = 0.75;
  const pw = cardW * ptPerCssPx;
  const ph = cardH * ptPerCssPx;
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: string | Uint8Array) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(u);
    len += u.length;
  };
  const obj = (n: number, ...body: (string | Uint8Array)[]) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    for (const b of body) push(b);
    push("\nendobj\n");
  };
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const ascii = (s: string) => s.replace(/[^\x20-\x7e]/gu, (c) => encodeURIComponent(c));
  const u16 = (t: string) =>
    "FEFF" +
    [...t]
      .map((ch) => {
        const c = ch.codePointAt(0)!;
        const h = (x: number) => x.toString(16).padStart(4, "0").toUpperCase();
        if (c < 0x10000) return h(c);
        const v = c - 0x10000;
        return h(0xd800 + (v >> 10)) + h(0xdc00 + (v & 0x3ff));
      })
      .join("");

  const catalogObj = 1;
  const pagesObj = 2;
  const infoObj = 3;
  let next = infoObj + 1;
  const plan = pages.map((p) => {
    const page = next++;
    const content = next++;
    const image = next++;
    const links = p.links.map(() => next++);
    return { page, content, image, links };
  });
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(catalogObj, `<< /Type /Catalog /Pages ${pagesObj} 0 R /Lang (${lang}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  obj(pagesObj, `<< /Type /Pages /Kids [${plan.map((p) => `${p.page} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  obj(infoObj, `<< /Title <${u16(title)}> /Creator (Protocol) >>`);
  pages.forEach((p, i) => {
    const n = plan[i]!;
    obj(
      n.page,
      `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${n.image} 0 R >> >> /Contents ${n.content} 0 R /Annots [${n.links.map((x) => `${x} 0 R`).join(" ")}] >>`,
    );
    const content = `q ${pw.toFixed(2)} 0 0 ${ph.toFixed(2)} 0 0 cm /Im0 Do Q`;
    obj(n.content, `<< /Length ${content.length} >>\nstream\n`, content, "\nendstream");
    obj(
      n.image,
      `<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
      p.jpeg,
      "\nendstream",
    );
    p.links.forEach((l, j) => {
      const x1 = l.x * ptPerCssPx;
      const x2 = (l.x + l.w) * ptPerCssPx;
      const y1 = ph - (l.y + l.h) * ptPerCssPx;
      const y2 = ph - l.y * ptPerCssPx;
      obj(
        n.links[j]!,
        `<< /Type /Annot /Subtype /Link /Rect [${x1.toFixed(2)} ${y1.toFixed(2)} ${x2.toFixed(2)} ${y2.toFixed(2)}] /Border [0 0 0] /Contents <${u16(l.label)}> /A << /S /URI /URI (${esc(ascii(l.href))}) >> >>`,
      );
    });
  });
  const xref = len;
  let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) x += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  push(x + `trailer\n<< /Size ${next} /Root ${catalogObj} 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
