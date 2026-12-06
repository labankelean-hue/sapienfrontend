/**
 * Standalone HTML documents for silent printing. Content mirrors the
 * canonical ReceiptPrint/InvoicePrint React components — same fields,
 * same values — rendered as self-contained pages the Electron print
 * window can load without the app shell.
 */

export interface PrintPayload {
  receipt_no: string;
  created_at: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  sale_type: string;
  channel?: string | null;
  payment_status: string;
  customers: { name: string; phone?: string | null } | null;
  branches: { name: string; phone?: string | null; address?: string | null } | null;
  cashier_name?: string | null;
  sale_items: { product_name: string; quantity: number; unit_price: number; subtotal: number; price_tier?: string | null }[];
  payments: { method: string; amount: number; reference: string | null }[];
  invoice_id?: string | null;
  invoice_no?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  tax?: number | null;
  pending_sync?: boolean;
  test?: boolean;
}

const money = (n: number) => `KES ${Number(n).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qty = (n: number) => String(n);
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function fmtDate(iso: string): string {
  try {
    return new Date(iso.replace(' ', 'T') + (iso.includes('Z') || iso.includes('+') ? '' : 'Z')).toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return esc(iso);
  }
}

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; background: #fff; font-family: "Courier New", ui-monospace, monospace; }
  .center { text-align: center; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .b { border-top: 1px dashed #000; margin: 5px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 1px 0; vertical-align: top; text-align: left; }
  .bold { font-weight: 700; }
  .sm { font-size: 10px; }
  .item-name { word-break: break-word; }
`;

/** Thermal receipt. paperMm: 58 or 80. */
export function receiptHtml(p: PrintPayload, paperMm = 80): string {
  const w = paperMm === 58 ? '58mm' : '80mm';
  const pad = paperMm === 58 ? '2mm' : '3mm';
  const fs = paperMm === 58 ? '11px' : '12px';
  const items = p.sale_items.map((it) => `
    <tr>
      <td class="item-name">${esc(it.product_name)}</td>
      <td style="text-align:right">${qty(it.quantity)}</td>
      <td style="text-align:right">${money(it.unit_price)}</td>
      <td style="text-align:right">${money(it.subtotal)}</td>
    </tr>`).join('');
  const pays = p.payments.map((pay) => `
    <div class="row"><span>${esc(pay.method.toUpperCase())}${pay.reference ? ` (${esc(pay.reference)})` : ''}</span><span>${money(pay.amount)}</span></div>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${BASE_CSS}
    body { width: ${w}; padding: ${pad}; font-size: ${fs}; line-height: 1.35; }
    @page { size: ${w} auto; margin: 0; }
  </style></head><body>
    <div class="center">
      <div class="bold" style="font-size:15px">SAPIEN FARMCARE</div>
      ${p.branches?.name ? `<div>${esc(p.branches.name)}</div>` : ''}
      ${p.branches?.address ? `<div class="sm">${esc(p.branches.address)}</div>` : ''}
      ${p.branches?.phone ? `<div class="sm">Tel: ${esc(p.branches.phone)}</div>` : ''}
      <div class="sm">Sales Receipt</div>
    </div>
    <div class="b"></div>
    <div class="row"><span>Receipt</span><span class="bold">${esc(p.receipt_no)}</span></div>
    <div class="row"><span>Date</span><span>${fmtDate(p.created_at)}</span></div>
    <div class="row"><span>Customer</span><span>${esc(p.customers?.name ?? 'Walk-in')}</span></div>
    ${p.customers?.phone ? `<div class="row"><span>Phone</span><span>${esc(p.customers.phone)}</span></div>` : ''}
    ${p.cashier_name ? `<div class="row"><span>Served by</span><span>${esc(p.cashier_name)}</span></div>` : ''}
    <div class="row"><span>Type</span><span>${esc(String(p.sale_type).toUpperCase())}</span></div>
    ${p.channel === 'wholesale' ? `<div class="row bold"><span>Channel</span><span>WHOLESALE</span></div>` : ''}
    ${p.pending_sync ? `<div class="row sm"><span>STATUS</span><span>PENDING SYNC</span></div>` : ''}
    <div class="b"></div>
    <table>
      <thead><tr style="border-bottom:1px dashed #000">
        <th>Item</th><th style="text-align:right">Qty</th><th style="text-align:right">Price</th><th style="text-align:right">Total</th>
      </tr></thead>
      <tbody>${items}</tbody>
    </table>
    <div class="b"></div>
    <div class="row bold" style="font-size:14px"><span>TOTAL</span><span>${money(p.total)}</span></div>
    ${pays}
    ${Number(p.balance_due) > 0 ? `<div class="row bold"><span>BALANCE DUE</span><span>${money(p.balance_due)}</span></div>` : ''}
    <div class="b"></div>
    <div class="center sm">
      Thank you for choosing Sapien Farmcare!<br />Goods once sold are non-refundable.
    </div>
    ${p.test ? `<div class="center sm" style="margin-top:6px">*** TEST PRINT ***</div>` : ''}
  </body></html>`;
}

function invoiceStatus(p: PrintPayload): string {
  if (Number(p.balance_due) > 0) return p.payment_status === 'partial' ? 'PART-PAID' : 'UNPAID';
  return 'PAID';
}

/** Larger-format invoice (A4 default; honours configured paper size). */
export function invoiceHtml(p: PrintPayload, paperSize = 'A4'): string {
  const isA4 = paperSize.toUpperCase().startsWith('A4');
  const w = isA4 ? '210mm' : paperSize;
  const fs = isA4 ? '12px' : '11px';
  const items = p.sale_items.map((it) => `
    <tr>
      <td class="item-name">${esc(it.product_name)}${it.price_tier && it.price_tier !== 'retail' ? ` <span class="sm">(${esc(it.price_tier)})</span>` : ''}</td>
      <td style="text-align:right">${qty(it.quantity)}</td>
      <td style="text-align:right">${money(it.unit_price)}</td>
      <td style="text-align:right">${money(it.subtotal)}</td>
    </tr>`).join('');
  const pays = p.payments.map((pay) => `
    <div class="row"><span>${esc(pay.method.toUpperCase())}${pay.reference ? ` (${esc(pay.reference)})` : ''}</span><span>${money(pay.amount)}</span></div>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    ${BASE_CSS}
    body { width: ${w}; max-width: ${w}; margin: 0 auto; padding: 12mm; font-size: ${fs}; line-height: 1.45; }
    @page { size: ${w} auto; margin: 10mm; }
    h1 { font-size: 18px; margin: 0; }
    .meta { width: 100%; border-collapse: collapse; margin: 8px 0; }
    .meta td { border: 1px solid #000; padding: 4px 6px; font-size: ${fs}; }
    .status { display: inline-block; border: 2px solid #000; padding: 2px 10px; font-weight: 700; margin-top: 6px; }
  </style></head><body>
    <div class="center">
      <h1>SAPIEN FARMCARE</h1>
      ${p.branches?.name ? `<div>${esc(p.branches.name)}</div>` : ''}
      ${p.branches?.address ? `<div class="sm">${esc(p.branches.address)}</div>` : ''}
      ${p.branches?.phone ? `<div class="sm">Tel: ${esc(p.branches.phone)}</div>` : ''}
      <div class="bold" style="font-size:15px;margin-top:8px">CREDIT INVOICE</div>
      <div class="status">${invoiceStatus(p)}</div>
    </div>
    <div class="b"></div>
    <table class="meta">
      <tr><td><b>Invoice</b></td><td>${esc(p.invoice_no ?? '—')}</td><td><b>Date</b></td><td>${fmtDate(p.created_at)}</td></tr>
      <tr><td><b>Sale Ref</b></td><td>${esc(p.receipt_no)}</td><td><b>Customer</b></td><td>${esc(p.customers?.name ?? '—')}${p.customers?.phone ? ` · ${esc(p.customers.phone)}` : ''}</td></tr>
      <tr><td><b>Served by</b></td><td>${esc(p.cashier_name ?? '—')}</td><td><b>Channel</b></td><td>${esc(String(p.channel ?? 'retail').toUpperCase())}</td></tr>
    </table>
    ${p.pending_sync ? `<div class="row sm"><span>STATUS</span><span>PENDING SYNC</span></div>` : ''}
    <div class="b"></div>
    <table>
      <thead><tr style="border-bottom:2px solid #000">
        <th>Description</th><th style="text-align:right">Qty</th><th style="text-align:right">Unit price</th><th style="text-align:right">Amount</th>
      </tr></thead>
      <tbody>${items}</tbody>
    </table>
    <div class="b"></div>
    <div style="max-width:60%;margin-left:auto">
      ${p.subtotal != null ? `<div class="row"><span>Subtotal</span><span>${money(p.subtotal)}</span></div>` : ''}
      ${p.discount != null && Number(p.discount) > 0 ? `<div class="row"><span>Discount</span><span>-${money(p.discount)}</span></div>` : ''}
      ${p.tax != null && Number(p.tax) > 0 ? `<div class="row"><span>Tax</span><span>${money(p.tax)}</span></div>` : ''}
      <div class="row bold" style="font-size:14px"><span>TOTAL</span><span>${money(p.total)}</span></div>
      ${pays}
      <div class="row"><span>AMOUNT PAID</span><span>${money(p.amount_paid)}</span></div>
      ${Number(p.balance_due) > 0 ? `<div class="row bold"><span>BALANCE DUE</span><span>${money(p.balance_due)}</span></div>` : ''}
    </div>
    <div class="b"></div>
    <div class="center sm">
      This is a credit invoice, not a receipt.<br />
      Please quote the invoice number for any payment or enquiry.
    </div>
    ${p.test ? `<div class="center sm" style="margin-top:6px">*** TEST PRINT ***</div>` : ''}
  </body></html>`;
}

export function docHtml(docType: string, payload: PrintPayload, paperSize?: string | null): string {
  if (docType === 'invoice' || docType === 'test_invoice') {
    return invoiceHtml(payload, paperSize || 'A4');
  }
  const mm = paperSize === '58mm' || paperSize === '58' ? 58 : 80;
  return receiptHtml(payload, mm);
}
