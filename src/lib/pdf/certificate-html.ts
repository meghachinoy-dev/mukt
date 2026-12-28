import QRCode from "qrcode";
import { escapeHtml, getEmbeddedAnekFontCss } from "./render-pdf";
import { formatDisplayDate } from "@/lib/domain/dates";
import { LABEL_COLOUR_CLASSES, type LabelColourClass } from "@/lib/config/app";

export interface CertificateRenderData {
  orgName: string;
  licenceNumber: string | null;
  orgAddress: string | null;
  certificateNumber: string;
  issuedDate: string;
  nextServiceDate: string | null;
  siteName: string;
  siteAddress: string;
  siteType: string;
  customerName: string;
  customerNameHi?: string | null;
  treatmentSummary: string;
  treatmentSummaryHi?: string | null;
  areasTreated: string[];
  technicianName: string;
  products: {
    name: string;
    activeIngredient: string | null;
    registrationNumber: string;
    labelColourClass: LabelColourClass;
    batchNumber: string | null;
    quantityUsed: number;
    unit: string;
    labelSafetyNotes: string;
  }[];
  beforePhotoUrl?: string | null;
  afterPhotoUrl?: string | null;
  signatureUrl?: string | null;
  signerName?: string | null;
  verifyUrl: string;
  revokedAt?: string | null;
}

export async function buildCertificateHtml(
  d: CertificateRenderData,
  lang: "en" | "hi" | "bilingual" = "bilingual"
): Promise<string> {
  const fontCss = getEmbeddedAnekFontCss();
  const qrSvg = await QRCode.toString(d.verifyUrl, {
    type: "svg",
    margin: 0,
    width: 112,
    color: { dark: "#10131A", light: "#FFFFFF" },
  });

  const showEn = lang === "en" || lang === "bilingual";
  const showHi = lang === "hi" || lang === "bilingual";

  const productRows = d.products
    .map((p) => {
      const cls = LABEL_COLOUR_CLASSES[p.labelColourClass] ?? LABEL_COLOUR_CLASSES.blue;
      return `
        <tr>
          <td>${escapeHtml(p.name)}${p.activeIngredient ? `<div class="muted">${escapeHtml(p.activeIngredient)}</div>` : ""}</td>
          <td>${escapeHtml(p.registrationNumber || "—")}</td>
          <td><span class="swatch" style="background:${cls.hex}"></span>${showEn ? escapeHtml(cls.labelEn) : ""}${showEn && showHi ? " / " : ""}${showHi ? escapeHtml(cls.labelHi) : ""}</td>
          <td>${escapeHtml(p.batchNumber || "—")}</td>
          <td class="num">${p.quantityUsed} ${escapeHtml(p.unit)}</td>
        </tr>`;
    })
    .join("");

  return `<!doctype html>
<html lang="${lang === "hi" ? "hi" : "en"}">
<head>
<meta charset="utf-8" />
<title>Certificate ${escapeHtml(d.certificateNumber)}</title>
<style>
  ${fontCss}
  * { box-sizing: border-box; }
  body {
    font-family: 'Anek Latin', 'Anek Devanagari', 'Lohit Devanagari', sans-serif;
    color: #10131A;
    margin: 0;
    padding: 0;
    font-size: 13px;
    line-height: 1.45;
    background: #FFFFFF;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    border-bottom: 2px solid #0B5C5E;
    padding-bottom: 12px;
    margin-bottom: 18px;
  }
  .brand { font-size: 20px; font-weight: 700; color: #0B5C5E; margin: 0; }
  .muted { color: #4A5568; font-size: 11px; }
  .title-block { text-align: right; }
  .cert-num { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .revoked { color: #C8341A; font-weight: 700; border: 1px solid #C8341A; padding: 3px 8px; display: inline-block; margin-top: 4px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 16px; }
  .field-label { font-size: 11px; color: #64748B; text-transform: uppercase; letter-spacing: 0.04em; margin-bottom: 2px; }
  .field-val { font-size: 14px; font-weight: 500; }
  h2 { font-size: 13px; font-weight: 600; color: #0B5C5E; border-bottom: 1px solid #E2E7EC; padding-bottom: 4px; margin: 16px 0 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th { text-align: left; color: #4A5568; border-bottom: 1px solid #CBD5E1; padding: 6px 4px; font-weight: 600; }
  td { border-bottom: 1px solid #E2E7EC; padding: 6px 4px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .swatch { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
  .photos { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
  .photo-box { border: 1px solid #E2E7EC; padding: 6px; border-radius: 4px; }
  .photo-box img { width: 100%; max-height: 150px; object-fit: cover; display: block; }
  .footer {
    margin-top: 22px;
    padding-top: 12px;
    border-top: 1px solid #E2E7EC;
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
  }
  .sig img { max-height: 52px; display: block; }
  .qr-block { text-align: center; width: 126px; }
  .qr-block svg { width: 96px; height: 96px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="brand">${escapeHtml(d.orgName)}</h1>
      ${d.licenceNumber ? `<div class="muted">${showEn ? "Licence" : "लाइसेंस"}: ${escapeHtml(d.licenceNumber)}</div>` : ""}
      ${d.orgAddress ? `<div class="muted">${escapeHtml(d.orgAddress)}</div>` : ""}
    </div>
    <div class="title-block">
      <div class="cert-num">
        ${showEn ? "Service Certificate" : ""}${showEn && showHi ? " / " : ""}${showHi ? "सेवा प्रमाणपत्र" : ""}
      </div>
      <div class="cert-num">${escapeHtml(d.certificateNumber)}</div>
      <div class="muted">${formatDisplayDate(d.issuedDate)}</div>
      ${d.revokedAt ? `<div class="revoked">REVOKED / रद्द</div>` : ""}
    </div>
  </div>

  <div class="grid">
    <div>
      <div class="field-label">${showEn ? "Customer & Site" : "ग्राहक एवं स्थल"}</div>
      <div class="field-val">${escapeHtml(d.customerName)}${d.customerNameHi && showHi && d.customerNameHi !== d.customerName ? ` (${escapeHtml(d.customerNameHi)})` : ""}</div>
      <div class="muted">${escapeHtml(d.siteName)} · ${escapeHtml(d.siteAddress)}</div>
    </div>
    <div>
      <div class="field-label">${showEn ? "Treatment & Technician" : "उपचार एवं तकनीशियन"}</div>
      <div class="field-val">${showEn ? escapeHtml(d.treatmentSummary) : ""}${showEn && showHi && d.treatmentSummaryHi ? " / " : ""}${showHi ? escapeHtml(d.treatmentSummaryHi || d.treatmentSummary) : ""}</div>
      <div class="muted">${showEn ? "Technician" : "तकनीशियन"}: ${escapeHtml(d.technicianName)}</div>
    </div>
    <div>
      <div class="field-label">${showEn ? "Areas Covered" : "उपचारित क्षेत्र"}</div>
      <div class="field-val">${escapeHtml(d.areasTreated.join(", ") || "—")}</div>
    </div>
    <div>
      <div class="field-label">${showEn ? "Next Service Date" : "अगली सेवा तिथि"}</div>
      <div class="field-val">${formatDisplayDate(d.nextServiceDate)}</div>
    </div>
  </div>

  <h2>${showEn ? "Products Used (entered from product label)" : ""}${showEn && showHi ? " · " : ""}${showHi ? "प्रयुक्त उत्पाद" : ""}</h2>
  <table>
    <thead>
      <tr>
        <th>${showEn ? "Product" : "उत्पाद"}</th>
        <th>${showEn ? "Reg. No." : "पंजीकरण सं."}</th>
        <th>${showEn ? "Label Class" : "लेबल वर्ग"}</th>
        <th>${showEn ? "Batch" : "बैच"}</th>
        <th class="num">${showEn ? "Qty" : "मात्रा"}</th>
      </tr>
    </thead>
    <tbody>
      ${productRows || `<tr><td colspan="5" class="muted">No products recorded.</td></tr>`}
    </tbody>
  </table>

  ${
    d.beforePhotoUrl || d.afterPhotoUrl
      ? `<h2>${showEn ? "Site Photos" : "साइट फ़ोटो"}</h2>
        <div class="photos">
          ${d.beforePhotoUrl ? `<div class="photo-box"><div class="muted">${showEn ? "Before" : "पहले"}</div><img src="${d.beforePhotoUrl}" alt="Before service" /></div>` : ""}
          ${d.afterPhotoUrl ? `<div class="photo-box"><div class="muted">${showEn ? "After" : "बाद में"}</div><img src="${d.afterPhotoUrl}" alt="After service" /></div>` : ""}
        </div>`
      : ""
  }

  <div class="footer">
    <div class="sig">
      <div class="field-label">${showEn ? "Customer Sign-Off" : "ग्राहक हस्ताक्षर"}</div>
      ${d.signatureUrl ? `<img src="${d.signatureUrl}" alt="Customer signature" />` : `<div style="height:40px;border-bottom:1px solid #94A3B8;width:180px"></div>`}
      <div class="muted">${escapeHtml(d.signerName || "")}</div>
    </div>
    <div class="qr-block">
      ${qrSvg}
      <div class="muted">${showEn ? "Scan to verify" : "सत्यापन हेतु स्कैन करें"}</div>
    </div>
  </div>
</body>
</html>`;
}
