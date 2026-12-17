import type { Sheet } from "./report.ts";

const utf8 = new TextEncoder();
const xml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function worksheet(sheet: Sheet, reference: (value: string) => number) {
  const rows = [sheet.headers, ...sheet.rows].map((row, i) => {
    const cells = row.map((value, j) => {
      const address = String.fromCharCode(65 + j) + (i + 1);
      // Shared strings keep user-supplied names out of Excel formulas.
      return typeof value === "number"
        ? `<c r="${address}"><v>${value}</v></c>`
        : `<c r="${address}" t="s"><v>${reference(value)}</v></c>`;
    });
    return `<row r="${i + 1}">${cells.join("")}</row>`;
  });
  const cols = sheet.headers
    .map(
      (h, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${h === "Status" ? 48 : 20}" customWidth="1"/>`,
    )
    .join("");
  return `<worksheet xmlns="${ns}"><sheetViews><sheetView rightToLeft="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${rows.join("")}</sheetData><autoFilter ref="A1:${String.fromCharCode(64 + sheet.headers.length)}${rows.length}"/></worksheet>`;
}

// Stored ZIP entries keep generation offline, using the browser's built-in binary APIs.
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ (i & 1 ? 0xedb88320 : 0);
  return i;
});
function zip(files: Record<string, string>) {
  const chunks: BlobPart[] = [],
    directory: BlobPart[] = [];
  let offset = 0,
    centralSize = 0;
  const names = Object.keys(files);
  for (const name of names) {
    const bytes = utf8.encode(files[name]),
      path = utf8.encode(name);
    let crc = 0xffffffff;
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true);
    header.setUint32(14, ~crc, true);
    header.setUint32(18, bytes.length, true);
    header.setUint32(22, bytes.length, true);
    header.setUint16(26, path.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer).set(new Uint8Array(header.buffer, 4), 6);
    central.setUint32(42, offset, true);
    directory.push(central.buffer, path);
    centralSize += 46 + path.length;
    chunks.push(header.buffer, path, bytes);
    offset += 30 + path.length + bytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, names.length, true);
  end.setUint16(10, names.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...directory, end.buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export function workbook(sheets: Sheet[]) {
  const relationships = (body: string) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`;
  const files: Record<string, string> = {
    "_rels/.rels": relationships(
      `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/>`,
    ),
    "xl/workbook.xml": `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships(
      `<Relationship Id="strings" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/>` +
        sheets
          .map(
            (_, i) =>
              `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
          )
          .join(""),
    ),
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
  };
  const strings = new Map<string, number>();
  let count = 0;
  function reference(value: string) {
    count++;
    if (!strings.has(value)) strings.set(value, strings.size);
    return strings.get(value)!;
  }
  sheets.forEach(
    (s, i) =>
      (files[`xl/worksheets/sheet${i + 1}.xml`] = worksheet(s, reference)),
  );
  files["xl/sharedStrings.xml"] =
    `<sst xmlns="${ns}" count="${count}" uniqueCount="${strings.size}">${Array.from(strings.keys(), (value) => `<si><t xml:space="preserve">${xml(value)}</t></si>`).join("")}</sst>`;
  return zip(files);
}
