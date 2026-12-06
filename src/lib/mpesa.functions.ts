import { createServerFn } from "@tanstack/react-start";
import { assertAuthenticated } from "@/lib/server-api";

interface StkInput {
  phone: string;
  amount: number;
  reference: string;
  description?: string;
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("254")) return digits;
  if (digits.startsWith("0")) return "254" + digits.slice(1);
  if (digits.startsWith("7") || digits.startsWith("1")) return "254" + digits;
  return digits;
}

export const initiateMpesaStk = createServerFn({ method: "POST" })
  .inputValidator((data: StkInput) => {
    if (!data?.phone) throw new Error("Phone required");
    if (!data?.amount || data.amount <= 0) throw new Error("Amount must be positive");
    if (!data?.reference) throw new Error("Reference required");
    return data;
  })
  .handler(async ({ data }) => {
    await assertAuthenticated();

    const consumerKey = process.env.MPESA_CONSUMER_KEY;
    const consumerSecret = process.env.MPESA_CONSUMER_SECRET;
    const shortcode = process.env.MPESA_SHORTCODE;
    const passkey = process.env.MPESA_PASSKEY;
    const env = (process.env.MPESA_ENV || "sandbox").toLowerCase();
    const callbackUrl = process.env.MPESA_CALLBACK_URL;

    if (!consumerKey || !consumerSecret || !shortcode || !passkey || !callbackUrl) {
      throw new Error(
        "M-Pesa credentials not configured. Ask an admin to set MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY, MPESA_CALLBACK_URL and (optionally) MPESA_ENV.",
      );
    }

    const base = env === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
    const auth = btoa(`${consumerKey}:${consumerSecret}`);

    const tokenRes = await fetch(`${base}/oauth/v1/generate?grant_type=client_credentials`, {
      headers: { Authorization: `Basic ${auth}` },
    });
    if (!tokenRes.ok) throw new Error(`M-Pesa auth failed [${tokenRes.status}]: ${await tokenRes.text()}`);
    const { access_token } = (await tokenRes.json()) as { access_token: string };

    const ts = new Date()
      .toISOString()
      .replace(/[-:TZ.]/g, "")
      .slice(0, 14);
    const password = btoa(`${shortcode}${passkey}${ts}`);
    const phone = normalizePhone(data.phone);
    const amount = Math.round(data.amount);

    const stkRes = await fetch(`${base}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: ts,
        TransactionType: "CustomerPayBillOnline",
        Amount: amount,
        PartyA: phone,
        PartyB: shortcode,
        PhoneNumber: phone,
        CallBackURL: callbackUrl,
        AccountReference: data.reference.slice(0, 12),
        TransactionDesc: (data.description || data.reference).slice(0, 20),
      }),
    });

    const body = await stkRes.text();
    if (!stkRes.ok) throw new Error(`STK push failed [${stkRes.status}]: ${body}`);
    const json = JSON.parse(body) as {
      MerchantRequestID?: string;
      CheckoutRequestID?: string;
      ResponseCode?: string;
      ResponseDescription?: string;
      CustomerMessage?: string;
    };
    if (json.ResponseCode && json.ResponseCode !== "0") {
      throw new Error(json.ResponseDescription || "STK push rejected");
    }
    return {
      merchantRequestId: json.MerchantRequestID,
      checkoutRequestId: json.CheckoutRequestID,
      message: json.CustomerMessage || "STK push sent — check your phone",
    };
  });
