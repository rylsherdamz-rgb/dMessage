import { ImageResponse } from 'next/og';

export const alt = 'dMessage: encrypted messages, wallet to wallet';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 72,
          background: '#000',
          color: '#fafafa',
          borderBottom: '24px solid #00ff88',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 24, fontSize: 44 }}>
          <div style={{ width: 44, height: 44, background: '#00ff88' }} />
          dMessage
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', fontSize: 92, lineHeight: 1.05 }}>
          <span>Encrypted messages,</span>
          <span style={{ color: '#00ff88' }}>wallet to wallet.</span>
        </div>
        <div style={{ display: 'flex', fontSize: 34, color: '#a0a0a8' }}>
          No phone number. No email. Open source on Stellar.
        </div>
      </div>
    ),
    size,
  );
}
