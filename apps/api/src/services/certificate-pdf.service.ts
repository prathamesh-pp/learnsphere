function ascii(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "?");
}
function pdfText(value: string): string { return ascii(value).replace(/[\\()]/g, "\\$&"); }
function degree(value: number): number { let result = -1; while (value) { result++; value >>>= 1; } return result; }
function gfMultiply(left: number, right: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) { product = (product << 1) ^ ((product >>> 7) * 0x11d); if ((right >>> bit) & 1) product ^= left; }
  return product;
}
function reedSolomon(data: number[], count: number): number[] {
  let generator = [1]; let root = 1;
  for (let index = 0; index < count; index++) {
    const next = Array(generator.length + 1).fill(0) as number[];
    generator.forEach((value, at) => { next[at] = next[at]! ^ value; next[at + 1] = next[at + 1]! ^ gfMultiply(value, root); });
    generator = next; root = gfMultiply(root, 2);
  }
  const remainder = Array(count).fill(0) as number[];
  for (const item of data) {
    const factor = item ^ remainder.shift()!; remainder.push(0);
    for (let index = 0; index < count; index++) remainder[index] = remainder[index]! ^ gfMultiply(generator[index + 1]!, factor);
  }
  return remainder;
}
function qrMatrix(value: string): boolean[][] {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > 75) throw new Error("Certificate verification URL exceeds the QR capacity.");
  const bits: number[] = [];
  const append = (number: number, width: number) => { for (let shift = width - 1; shift >= 0; shift--) bits.push((number >>> shift) & 1); };
  append(4, 4); append(bytes.length, 8); for (const byte of bytes) append(byte, 8);
  const capacity = 80 * 8; append(0, Math.min(4, capacity - bits.length)); while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let index = 0; index < bits.length; index += 8) data.push(Number.parseInt(bits.slice(index, index + 8).join(""), 2));
  while (data.length < 80) data.push(data.length % 2 ? 0x11 : 0xec);
  const codewords = [...data, ...reedSolomon(data, 20)];
  const size = 33; const matrix = Array.from({ length: size }, () => Array(size).fill(false) as boolean[]); const fixed = Array.from({ length: size }, () => Array(size).fill(false) as boolean[]);
  const setFixed = (x: number, y: number, dark: boolean) => { if (x >= 0 && y >= 0 && x < size && y < size) { matrix[y]![x] = dark; fixed[y]![x] = true; } };
  const finder = (cx: number, cy: number) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); setFixed(cx + dx, cy + dy, d !== 2 && d <= 3); } };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFixed(26 + dx, 26 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  for (let coordinate = 8; coordinate < size - 8; coordinate++) { setFixed(coordinate, 6, coordinate % 2 === 0); setFixed(6, coordinate, coordinate % 2 === 0); }
  const formatPositions: [number, number][] = [];
  for (let index = 0; index <= 5; index++) formatPositions.push([8, index]);
  formatPositions.push([8, 7], [8, 8], [7, 8]);
  for (let index = 9; index < 15; index++) formatPositions.push([14 - index, 8]);
  for (let index = 0; index < 8; index++) formatPositions.push([size - 1 - index, 8]);
  for (let index = 8; index < 15; index++) formatPositions.push([8, size - 15 + index]);
  formatPositions.forEach(([x, y]) => { fixed[y]![x] = true; }); setFixed(8, size - 8, true);
  let bitIndex = 0; let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) { const x = right - offset; if (fixed[y]![x]) continue; matrix[y]![x] = bitIndex < codewords.length * 8 ? ((codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1) === 1 : false; bitIndex++; }
    }
    upward = !upward;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y]![x] && (x + y) % 2 === 0) matrix[y]![x] = !matrix[y]![x];
  const formatData = 8;
  let remainder = formatData << 10;
  while (degree(remainder) >= 10) remainder ^= 0x537 << (degree(remainder) - 10);
  const format = ((formatData << 10) | remainder) ^ 0x5412;
  formatPositions.forEach(([x, y], index) => { matrix[y]![x] = ((format >>> index) & 1) === 1; });
  matrix[size - 8]![8] = true;
  return matrix;
}

export type CertificatePdfData = { certificateId: string; studentName: string; courseTitle: string; organizationName: string; issuerName: string; completedAt: Date; issuedAt: Date; verificationUrl: string };
export function generateCertificatePdf(data: CertificatePdfData): Buffer {
  const qr = qrMatrix(data.verificationUrl); const commands: string[] = [];
  const line = (x1: number, y1: number, x2: number, y2: number, color: string, width = 1) => commands.push(`${color} RG ${width} w ${x1} ${y1} m ${x2} ${y2} l S`);
  const rect = (x: number, y: number, w: number, h: number, color: string) => commands.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
  const text = (x: number, y: number, size: number, value: string, font = "F1", color = "0.15 0.18 0.25") => commands.push(`${color} rg BT /${font} ${size} Tf ${x} ${y} Td (${pdfText(value)}) Tj ET`);
  rect(0, 0, 842, 595, "0.985 0.98 0.955"); rect(18, 18, 806, 559, "1 1 1");
  line(42, 540, 800, 540, "0.72 0.62 0.35", 1.6); line(42, 55, 800, 55, "0.72 0.62 0.35", 1.6);
  text(58, 510, 12, "LEARNSPHERE  /  CERTIFICATE OF COMPLETION", "F2", "0.32 0.39 0.55");
  text(58, 444, 38, "Certificate of Completion", "F2", "0.12 0.17 0.29");
  text(58, 395, 14, "This certifies that", "F1", "0.38 0.42 0.49");
  text(58, 348, 30, data.studentName, "F2", "0.17 0.26 0.43");
  text(58, 310, 14, "has successfully completed", "F1", "0.38 0.42 0.49");
  text(58, 263, 25, data.courseTitle, "F2", "0.17 0.26 0.43");
  text(58, 226, 14, `Issued by ${data.organizationName}`, "F1", "0.30 0.34 0.42");
  text(58, 195, 12, `Authorized issuer: ${data.issuerName}`, "F1", "0.38 0.42 0.49");
  text(58, 145, 11, `Completed ${data.completedAt.toISOString().slice(0, 10)}   /   Issued ${data.issuedAt.toISOString().slice(0, 10)}`, "F1", "0.38 0.42 0.49");
  text(58, 102, 10, `Certificate ID  ${data.certificateId}`, "F2", "0.26 0.31 0.4");
  const scale = 2.05; const originX = 728; const originY = 76;
  for (let y = 0; y < qr.length; y++) for (let x = 0; x < qr.length; x++) if (qr[y]![x]) rect(originX + x * scale, originY + (qr.length - 1 - y) * scale, scale, scale, "0.08 0.11 0.18");
  text(699, 58, 8, "SCAN TO VERIFY", "F2", "0.32 0.39 0.55");
  const stream = commands.join("\n"); const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    `<< /Length ${Buffer.byteLength(stream, "ascii")} >>\nstream\n${stream}\nendstream`,
  ];
  let output = "%PDF-1.4\n%LearnSphere\n"; const offsets = [0];
  for (let index = 0; index < objects.length; index++) { offsets.push(Buffer.byteLength(output, "ascii")); output += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`; }
  const xref = Buffer.byteLength(output, "ascii"); output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index++) output += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output, "ascii");
}
