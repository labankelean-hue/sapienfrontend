import { useEffect } from "react";
import { money, qty, dateTime } from "@/lib/format";
import logo from "@/assets/sapien-logo.png.asset.json";

export interface PrintableSale {
  /** Local/remote sale row id — used by the desktop print engine for reprints. */
  sale_id?: string | null;
  receipt_no: string;
  created_at: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  sale_type: string;
  /** 'retail' | 'wholesale' — absent on legacy receipts means retail. */
  channel?: string | null;
  payment_status: string;
  customers: { name: string; phone?: string | null } | null;
  branches: { name: string; phone?: string | null; address?: string | null } | null;
  cashier_name?: string | null;
  sale_items: { product_name: string; quantity: number; unit_price: number; subtotal: number }[];
  payments: { method: string; amount: number; reference: string | null }[];
  /** Canonical credit-invoice identity, present on credit sales. */
  invoice_id?: string | null;
  invoice_no?: string | null;
  subtotal?: number | null;
  discount?: number | null;
  tax?: number | null;
  /** True when the sale is only saved on the device and still awaiting sync. */
  pending_sync?: boolean;
}

/**
 * 80mm thermal receipt. Hidden on screen, shown when printing.
 */
export function ReceiptPrint({ sale }: { sale: PrintableSale }) {
  useEffect(() => {
    const id = "receipt-print-style";
    if (document.getElementById(id)) return;
    const style = document.createElement("style");
    style.id = id;
    style.textContent = `
      @media print {
        body * { visibility: hidden !important; }
        #receipt-print, #receipt-print * { visibility: visible !important; }
        #receipt-print {
          position: absolute !important;
          left: 0; top: 0; width: 80mm; padding: 3mm;
          color: #000; background: #fff;
          font-family: "Courier New", ui-monospace, monospace;
          font-size: 12px; line-height: 1.35;
        }
        #receipt-print img.rc-logo { display: block; margin: 0 auto 4px; width: 22mm; height: auto; }
        #receipt-print .rc-center { text-align: center; }
        #receipt-print .rc-row { display: flex; justify-content: space-between; gap: 4px; }
        #receipt-print .rc-b { border-top: 1px dashed #000; margin: 4px 0; }
        #receipt-print table { width: 100%; border-collapse: collapse; }
        #receipt-print th, #receipt-print td { padding: 1px 0; vertical-align: top; }
        #receipt-print .rc-bold { font-weight: 700; }
        #receipt-print .rc-sm { font-size: 10px; }
        @page { size: 80mm auto; margin: 0; }
      }
      /* Keep it hidden on-screen */
      #receipt-print { display: none; }
      @media print { #receipt-print { display: block !important; } }
    `;
    document.head.appendChild(style);
  }, []);

  const branchName = sale.branches?.name ?? "";
  const branchPhone = sale.branches?.phone ?? "";
  const branchAddr = sale.branches?.address ?? "";

  return (
    <div id="receipt-print">
      <div className="rc-center">
        <img src={logo.url} alt="" className="rc-logo" />
        <div className="rc-bold" style={{ fontSize: 14 }}>SAPIEN FARMCARE</div>
        {branchName && <div>{branchName}</div>}
        {branchAddr && <div className="rc-sm">{branchAddr}</div>}
        {branchPhone && <div className="rc-sm">Tel: {branchPhone}</div>}
        <div className="rc-sm">Sales Receipt</div>
      </div>

      <div className="rc-b" />
      <div className="rc-row"><span>Receipt</span><span className="rc-bold">{sale.receipt_no}</span></div>
      <div className="rc-row"><span>Date</span><span>{dateTime(sale.created_at)}</span></div>
      <div className="rc-row"><span>Customer</span><span>{sale.customers?.name ?? "Walk-in"}</span></div>
      {sale.customers?.phone && (
        <div className="rc-row"><span>Phone</span><span>{sale.customers.phone}</span></div>
      )}
      {sale.cashier_name && (
        <div className="rc-row"><span>Served by</span><span>{sale.cashier_name}</span></div>
      )}
      <div className="rc-row"><span>Type</span><span>{sale.sale_type.toUpperCase()}</span></div>
      {sale.channel === "wholesale" && (
        <div className="rc-row rc-bold"><span>Channel</span><span>WHOLESALE</span></div>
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
          {sale.sale_items.map((it, i) => (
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
      <div className="rc-row rc-bold" style={{ fontSize: 13 }}>
        <span>TOTAL</span><span>{money(sale.total)}</span>
      </div>
      {sale.payments.map((p, i) => (
        <div key={i} className="rc-row">
          <span>{p.method.toUpperCase()}{p.reference ? ` (${p.reference})` : ""}</span>
          <span>{money(p.amount)}</span>
        </div>
      ))}
      {sale.balance_due > 0 && (
        <div className="rc-row rc-bold">
          <span>BALANCE DUE</span><span>{money(sale.balance_due)}</span>
        </div>
      )}

      <div className="rc-b" />
      <div className="rc-center rc-sm">
        Thank you for choosing Sapien Farmcare!<br />
        Goods once sold are non-refundable.
      </div>
    </div>
  );
}
