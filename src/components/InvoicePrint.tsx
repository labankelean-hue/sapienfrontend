import { useEffect } from "react";
import { money, qty, dateTime } from "@/lib/format";
import logo from "@/assets/sapien-logo.png.asset.json";
import type { PrintableSale } from "@/components/ReceiptPrint";

/**
 * Canonical credit invoice document. NOT a receipt: it never claims a
 * payment was received — it shows the invoiced sale value, tenders already
 * applied, and the outstanding balance derived from canonical sale/payment
 * records. Rendered only while printing; hidden on screen.
 */
export interface PrintableInvoice extends PrintableSale {
  invoice_no: string;
  invoice_id?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  tax?: number | null;
}

export function invoiceStatus(sale: Pick<PrintableInvoice, "payment_status" | "balance_due">): string {
  if (Number(sale.balance_due) > 0) {
    return sale.payment_status === "partial" ? "PART-PAID" : "UNPAID";
  }
  return "PAID";
}

export function InvoicePrint({ invoice }: { invoice: PrintableInvoice }) {
  useEffect(() => {
    const id = "invoice-print-style";
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = `
      @media print {
        body * { visibility: hidden !important; }
        #invoice-print, #invoice-print * { visibility: visible !important; }
        #invoice-print {
          position: absolute !important;
          left: 0; top: 0; width: 80mm; padding: 3mm;
          color: #000; background: #fff;
          font-family: "Courier New", ui-monospace, monospace;
          font-size: 12px; line-height: 1.35;
        }
        #invoice-print img.rc-logo { display: block; margin: 0 auto 4px; width: 22mm; height: auto; }
        #invoice-print .rc-center { text-align: center; }
        #invoice-print .rc-row { display: flex; justify-content: space-between; gap: 4px; }
        #invoice-print .rc-b { border-top: 1px dashed #000; margin: 4px 0; }
        #invoice-print table { width: 100%; border-collapse: collapse; }
        #invoice-print th, #invoice-print td { padding: 1px 0; vertical-align: top; }
        #invoice-print .rc-bold { font-weight: 700; }
        #invoice-print .rc-sm { font-size: 10px; }
        @page { size: 80mm auto; margin: 0; }
      }
      #invoice-print { display: none; }
      @media print { #invoice-print { display: block !important; } }
    `;
    document.head.appendChild(style);
  }, []);

  const branchName = invoice.branches?.name ?? "";
  const branchPhone = invoice.branches?.phone ?? "";
  const branchAddr = invoice.branches?.address ?? "";
  const status = invoiceStatus(invoice);
  const channel = invoice.channel === "wholesale" ? "WHOLESALE" : "RETAIL";

  return (
    <div id="invoice-print">
      <div className="rc-center">
        <img src={logo.url} alt="" className="rc-logo" />
        <div className="rc-bold" style={{ fontSize: 14 }}>SAPIEN FARMCARE</div>
        {branchName && <div>{branchName}</div>}
        {branchAddr && <div className="rc-sm">{branchAddr}</div>}
        {branchPhone && <div className="rc-sm">Tel: {branchPhone}</div>}
        <div className="rc-bold" style={{ fontSize: 13 }}>CREDIT INVOICE</div>
        <div className="rc-sm rc-bold">{status}</div>
      </div>

      <div className="rc-b" />
      <div className="rc-row"><span>Invoice</span><span className="rc-bold">{invoice.invoice_no}</span></div>
      <div className="rc-row"><span>Date</span><span>{dateTime(invoice.created_at)}</span></div>
      <div className="rc-row"><span>Sale Ref</span><span>{invoice.receipt_no}</span></div>
      <div className="rc-row"><span>Customer</span><span>{invoice.customers?.name ?? "—"}</span></div>
      {invoice.customers?.phone && (
        <div className="rc-row"><span>Phone</span><span>{invoice.customers.phone}</span></div>
      )}
      {invoice.cashier_name && (
        <div className="rc-row"><span>Served by</span><span>{invoice.cashier_name}</span></div>
      )}
      <div className="rc-row"><span>Channel</span><span>{channel}</span></div>
      {invoice.pending_sync && (
        <div className="rc-row rc-sm"><span>STATUS</span><span>PENDING SYNC</span></div>
      )}

      <div className="rc-b" />
      <table>
        <thead>
          <tr style={{ borderBottom: "1px dashed #000" }}>
            <th style={{ textAlign: "left" }}>Item</th>
            <th style={{ textAlign: "right" }}>Qty</th>
            <th style={{ textAlign: "right" }}>Price</th>
            <th style={{ textAlign: "right" }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {invoice.sale_items.map((it, i) => (
            <tr key={i}>
              <td style={{ textAlign: "left" }}>{it.product_name}</td>
              <td style={{ textAlign: "right" }}>{qty(it.quantity)}</td>
              <td style={{ textAlign: "right" }}>{money(it.unit_price)}</td>
              <td style={{ textAlign: "right" }}>{money(it.subtotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="rc-b" />
      {invoice.subtotal != null && (
        <div className="rc-row"><span>Subtotal</span><span>{money(invoice.subtotal)}</span></div>
      )}
      {invoice.discount != null && Number(invoice.discount) > 0 && (
        <div className="rc-row"><span>Discount</span><span>-{money(invoice.discount)}</span></div>
      )}
      {invoice.tax != null && Number(invoice.tax) > 0 && (
        <div className="rc-row"><span>Tax</span><span>{money(invoice.tax)}</span></div>
      )}
      <div className="rc-row rc-bold" style={{ fontSize: 13 }}>
        <span>TOTAL</span><span>{money(invoice.total)}</span>
      </div>
      {invoice.payments.map((p, i) => (
        <div key={i} className="rc-row">
          <span>{p.method.toUpperCase()}{p.reference ? ` (${p.reference})` : ""}</span>
          <span>{money(p.amount)}</span>
        </div>
      ))}
      <div className="rc-row">
        <span>AMOUNT PAID</span><span>{money(invoice.amount_paid)}</span>
      </div>
      {Number(invoice.balance_due) > 0 && (
        <div className="rc-row rc-bold">
          <span>BALANCE DUE</span><span>{money(invoice.balance_due)}</span>
        </div>
      )}

      <div className="rc-b" />
      <div className="rc-center rc-sm">
        This is a credit invoice, not a receipt.<br />
        Please quote the invoice number for any payment or enquiry.
      </div>
    </div>
  );
}
