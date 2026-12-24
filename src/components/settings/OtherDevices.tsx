import { useEffect, useState } from 'react';
import { homeAddress } from '../../services/homeAddress';
import { isOnServerComputer } from '../../services/ollama';
import { generateQRCodeDataUrl } from '../../services/sharing';

/** How to open the app on a phone or tablet at home */
export function OtherDevices() {
  const [address, setAddress] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void homeAddress().then(async (url) => {
      if (cancelled) return;
      setAddress(url);
      if (isOnServerComputer(new URL(url).hostname)) return;
      const image = await generateQRCodeDataUrl(url).catch(() => null);
      if (!cancelled) setQrCode(image);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (address === null) return null;
  if (isOnServerComputer(new URL(address).hostname)) {
    return (
      <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
        No home network found. Connect this computer to your Wi-Fi or router, and start Recipe Runner with run.bat, run.sh
        or "npm start".
      </p>
    );
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center' }}>
      {qrCode && <img src={qrCode} alt="QR code that opens Recipe Runner" width={132} height={132} style={{ borderRadius: '0.5rem' }} />}
      <div style={{ flex: '1 1 12rem', minWidth: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
        <div style={{ fontWeight: 600, fontSize: '1.0625rem', color: 'var(--text-primary)', overflowWrap: 'anywhere' }}>{address}</div>
        <p style={{ marginTop: '0.375rem' }}>
          Scan this with the phone's camera, or type the address. The phone must be on the same Wi-Fi. Each device keeps its
          own recipes: use Share on a recipe to copy it to another one.
        </p>
      </div>
    </div>
  );
}
