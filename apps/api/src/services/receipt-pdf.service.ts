function safeText(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, "\\$&"); }
const rupees = (paise: number) => `INR ${(paise / 100).toFixed(2)}`;

export function generatePurchaseReceiptPdf(order: { orderNumber: string; createdAt: Date | string; paidAt?: Date | string | null; status: string; currency: string; items: { title: string; unitPricePaise: number; discountPaise: number }[]; subtotalPaise: number; couponDiscountPaise: number; totalPaise: number; payment?: { status?: string } | null }) {
  const items = order.items.slice(0, 20); const rows = ["LEARN SPHERE  /  PURCHASE RECEIPT", `Receipt number: ${order.orderNumber}`, `Order date: ${new Date(order.createdAt).toISOString().slice(0, 10)}`, `Payment status: ${order.payment?.status ?? order.status}`, "", "COURSE                                      AMOUNT", ...items.map((item) => `${item.title.slice(0, 38)}    ${rupees(item.unitPricePaise - item.discountPaise)}`), "", `Subtotal: ${rupees(order.subtotalPaise)}`, `Coupon discount: -${rupees(order.couponDiscountPaise)}`, `Total paid: ${rupees(order.totalPaise)}`, "", "This receipt records the LearnSphere order only. It is not a tax invoice."];
  const commands = rows.map((row, index) => `BT /${index === 0 ? "F2 16" : "F1 10"} Tf 52 ${790 - index * 28} Td (${safeText(row)}) Tj ET`).join("\n");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>", `<< /Length ${Buffer.byteLength(commands, "ascii")} >>\nstream\n${commands}\nendstream`];
  let output = "%PDF-1.4\n%LearnSphere\n"; const offsets = [0];
  for (let index = 0; index < objects.length; index++) { offsets.push(Buffer.byteLength(output, "ascii")); output += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`; }
  const xref = Buffer.byteLength(output, "ascii"); output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index++) output += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(output, "ascii");
}
