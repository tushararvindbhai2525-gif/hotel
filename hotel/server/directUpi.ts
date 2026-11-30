import QRCode from 'qrcode';

export interface DirectUpiQrResult {
  qrPayload: string;
  qrImageDataUrl: string;
}

export function isValidUpiVpa(vpa: string | undefined): boolean {
  if (!vpa) return false;
  const trimmed = vpa.trim();
  return /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,64}$/.test(trimmed);
}

/**
 * Generates a direct NPCI UPI intent QR (`upi://pay?...`) using the restaurant's own UPI ID.
 * No payment gateway, API keys, or external network requests are used.
 * Staff verify receipt in their UPI app/soundbox and mark the bill paid manually.
 */
export async function generateDirectUpiQr(params: {
  vpa: string;
  merchantName: string;
  billNumber: string;
  amountPaise: number;
}): Promise<DirectUpiQrResult> {
  const amountRupees = (params.amountPaise / 100).toFixed(2);
  const query = new URLSearchParams({
    pa: params.vpa.trim(),
    pn: params.merchantName.trim().slice(0, 50),
    am: amountRupees,
    cu: 'INR',
    tn: `Bill ${params.billNumber}`,
  });
  const qrPayload = `upi://pay?${query.toString()}`;
  const qrImageDataUrl = await QRCode.toDataURL(qrPayload, {
    margin: 2,
    width: 280,
    color: { dark: '#171717', light: '#FFFFFF' },
  });
  return { qrPayload, qrImageDataUrl };
}
