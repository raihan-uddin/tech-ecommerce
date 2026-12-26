import { drawQr } from "../builder/quote";
import { formatPrice } from "../email/format";
import type { Locale } from "../email/templates";
import { newPdf, write, type Doc } from "../invoice/pdf";
import { settleFirst } from "../payments/unsettled-payments";
import type { ParcelLabel } from "./data";

/**
 * Parcel labels as a PDF (issue 495), drawn like the invoice: pdfkit, Hind Siliguri in script
 * runs (so Bangla names and addresses are shaped), business details from settings. Two sizes:
 * a 100 × 150 mm thermal label per page, or A4 with four labels a sheet.
 */

const T = {
  en: {
    labels: "Parcel labels",
    from: "From",
    to: "Deliver to",
    phone: "Phone",
    order: "Order",
    parcel: (n: number, count: number) => `Parcel ${n} of ${count}`,
    courier: "Courier",
    own: "Delivery: our own team",
    tracking: "Tracking number",
    cod: "Cash to collect (COD)",
    nothing: "Collect no cash",
    unsure: "Check with the office",
  },
  bn: {
    labels: "পার্সেল লেবেল",
    from: "প্রেরক",
    to: "প্রাপক",
    phone: "ফোন",
    order: "অর্ডার নম্বর",
    parcel: (n: number, count: number) => `পার্সেল ${n} / ${count}`,
    courier: "কুরিয়ার",
    own: "ডেলিভারি: আমাদের নিজস্ব টিম",
    tracking: "ট্র্যাকিং নম্বর",
    cod: "ক্যাশ নিতে হবে (COD)",
    nothing: "কোনো ক্যাশ নিতে হবে না",
    unsure: "অফিসে জেনে নিন",
  },
} as const;

const MM = 72 / 25.4;

export const LABEL_SIZES = ["100x150", "a4"] as const;
export type LabelSize = (typeof LABEL_SIZES)[number];
export type Box = { x: number; y: number; w: number; h: number };

/**
 * The page (points) and where its labels go. 100 × 150 mm: the label is the page. A4: four
 * quarters (105 × 148.5 mm each), so a sheet cuts into four with one cross cut.
 */
export function sheet(size: LabelSize): { page: [number, number]; slots: Box[] } {
  if (size === "100x150") {
    const page: [number, number] = [100 * MM, 150 * MM];
    return { page, slots: [{ x: 0, y: 0, w: page[0], h: page[1] }] };
  }
  const page: [number, number] = [210 * MM, 297 * MM];
  const [w, h] = [page[0] / 2, page[1] / 2];
  return {
    page,
    slots: [0, 1, 2, 3].map((i) => ({ x: (i % 2) * w, y: Math.floor(i / 2) * h, w, h })),
  };
}

/** Pages needed for `count` labels. */
export const pageCount = (count: number, size: LabelSize) =>
  Math.ceil(count / sheet(size).slots.length);

const PAD = 12;
const QR = 62;
const DETAILS_H = 104;
const COD_H = 46;

/**
 * Draws one label inside `box`. The sender (beside the QR code) and the recipient flow down from
 * the top; the order, courier and the amount to collect are fixed to the bottom. Returns where
 * each part ended and where the next starts (tests check the longest texts do not run into it).
 */
export function drawLabel(doc: Doc, label: ParcelLabel, box: Box, locale: Locale) {
  const t = T[locale];
  const x = box.x + PAD;
  const width = box.w - PAD * 2;
  const line = (y: number) =>
    doc
      .lineWidth(0.7)
      .moveTo(x, y)
      .lineTo(x + width, y)
      .stroke();

  // Sender (the return address), with the QR code of the tracking number or order beside it.
  const top = box.y + PAD;
  const beside = width - QR - 10;
  doc.fillOpacity(1);
  drawQr(doc, label.code, x + width - QR, top, QR);
  let y = write(doc, t.from, x, top, { size: 7, muted: true, width: beside });
  y = write(doc, label.sender.name, x, y, { size: 10.5, bold: true, width: beside });
  for (const text of [
    label.sender.phone && `${t.phone}: ${label.sender.phone}`,
    label.sender.address,
  ]) {
    if (text) y = write(doc, text, x, y, { size: 7.5, width: beside });
  }
  y = Math.max(y, top + QR);
  line(y + 4);

  // Recipient.
  y = write(doc, t.to, x, y + 9, { size: 7, muted: true, width });
  y = write(doc, label.recipient.name, x, y, { size: 13, bold: true, width });
  y = write(doc, label.recipient.phone, x, y, { size: 13, bold: true, width });
  y = write(doc, label.recipient.address, x, y + 2, { size: 9.5, width });
  if (label.recipient.district) {
    y = write(doc, label.recipient.district, x, y + 2, { size: 12, bold: true, width });
  }
  const textBottom = y;

  // Fixed to the bottom: order, parcel, courier and tracking number, then the amount to collect.
  const codTop = box.y + box.h - PAD - COD_H;
  const fixedTop = codTop - DETAILS_H;
  line(fixedTop);
  write(doc, t.parcel(label.parcel.n, label.parcel.count), x, fixedTop + 9, {
    width,
    right: true,
  });
  let dy = write(doc, `${t.order} #${label.order_number}`, x, fixedTop + 6, {
    size: 13,
    bold: true,
    width: width / 2,
  });
  if (label.own_delivery) dy = write(doc, t.own, x, dy + 1, { width });
  if (label.courier) dy = write(doc, `${t.courier}: ${label.courier}`, x, dy + 1, { width });
  if (label.tracking_number) {
    dy = write(doc, t.tracking, x, dy + 3, { size: 7, muted: true, width });
    dy = write(doc, label.tracking_number, x, dy, { size: 10.5, bold: true, width });
  }

  doc.lineWidth(1.2).rect(x, codTop, width, COD_H).stroke();
  if (label.unsettled) {
    const warning = settleFirst(label.unsettled)[locale];
    write(doc, warning, x + 8, codTop + 6, { size: 8, bold: true, width: width - 16 });
    return { textBottom, fixedTop, detailsBottom: dy, codTop };
  }
  write(doc, label.cod_amount === 0 ? t.nothing : t.cod, x + 8, codTop + 6, {
    size: 8,
    width: width - 16,
  });
  write(
    doc,
    label.cod_amount === null ? t.unsure : formatPrice(label.cod_amount),
    x + 8,
    codTop + 17,
    {
      size: 18,
      bold: true,
      width: width - 16,
    },
  );
  return { textBottom, fixedTop, detailsBottom: dy, codTop };
}

/** One PDF with every label: a page each at 100 × 150 mm, four a page on A4 (cut lines drawn). */
export function renderLabels(
  labels: ParcelLabel[],
  size: LabelSize,
  locale: Locale,
): Promise<Buffer> {
  const { doc, done } = newPdf(locale, T[locale].labels);
  const { page, slots } = sheet(size);
  labels.forEach((label, i) => {
    const slot = slots[i % slots.length]!;
    if (i % slots.length === 0) {
      doc.addPage({ size: page, margin: 0 });
      if (slots.length > 1) {
        doc
          .lineWidth(0.4)
          .dash(3, { space: 3 })
          .moveTo(page[0] / 2, 0)
          .lineTo(page[0] / 2, page[1])
          .moveTo(0, page[1] / 2)
          .lineTo(page[0], page[1] / 2)
          .stroke()
          .undash();
      }
    }
    drawLabel(doc, label, slot, locale);
  });
  doc.end();
  return done;
}
