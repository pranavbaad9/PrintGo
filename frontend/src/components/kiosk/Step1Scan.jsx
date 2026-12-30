import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Scan } from 'lucide-react';

export const Step1Scan = ({ mobileUrl }) => (
  <div className="kiosk-scan-grid animate-fade-in">
    <div className="kiosk-scan-left">
      <div
        className="animate-float"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: '0.45rem 0.9rem',
          background: 'var(--primary-50)',
          border: '1px solid var(--primary-100)',
          borderRadius: 'var(--radius-full)',
          marginBottom: '1.1rem',
        }}
      >
        <Scan size={18} style={{ color: 'var(--primary-color)' }} />
        <span style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--primary-700)', letterSpacing: '0.02em' }}>
          Self-Service Print Kiosk
        </span>
      </div>

      <h1
        className="font-extrabold"
        style={{
          fontSize: 'clamp(2.25rem, 3.6vw, 3.25rem)',
          lineHeight: 1.08,
          marginBottom: '0.75rem',
          letterSpacing: '-0.03em',
        }}
      >
        Scan to <span className="gradient-text">Print</span>
      </h1>

      <p
        className="text-muted"
        style={{ fontSize: '1.0625rem', maxWidth: 440, marginBottom: '1.35rem', lineHeight: 1.5 }}
      >
        Point your phone&apos;s camera at the QR code to upload, pay, and print instantly.
      </p>

      <div className="kiosk-scan-hints">
        {['1. Scan QR', '2. Upload & Pay', '3. Collect Print'].map((item) => (
          <span
            key={item}
            style={{
              padding: '0.4rem 0.85rem',
              background: 'white',
              border: '1px solid var(--gray-200)',
              borderRadius: 'var(--radius-full)',
              fontSize: '0.8125rem',
              fontWeight: 600,
              color: 'var(--gray-700)',
              boxShadow: 'var(--shadow-xs)',
            }}
          >
            {item}
          </span>
        ))}
      </div>

      <div
        className="animate-slide-up"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.65rem',
          color: 'var(--text-main)',
          background: 'white',
          padding: '0.6rem 1.25rem',
          borderRadius: 'var(--radius-full)',
          boxShadow: 'var(--shadow-sm)',
          border: '1px solid var(--gray-100)',
        }}
      >
        <div
          style={{
            width: 9,
            height: 9,
            borderRadius: '50%',
            background: 'var(--primary-color)',
            animation: 'pulse 1.5s ease-in-out infinite',
          }}
        />
        <p className="text-sm font-semibold">Waiting for connection...</p>
      </div>
    </div>

    <div style={{ position: 'relative', display: 'inline-flex', justifyContent: 'center' }}>
      <div
        style={{
          position: 'absolute',
          inset: -16,
          background: 'var(--primary-200)',
          borderRadius: 'var(--radius-full)',
          filter: 'blur(26px)',
          opacity: 0.45,
          animation: 'pulse 3s ease-in-out infinite',
        }}
      />
      <div
        style={{
          padding: '1.5rem',
          background: 'white',
          borderRadius: 'var(--radius-2xl)',
          boxShadow: 'var(--shadow-xl), 0 0 0 1px var(--gray-100)',
          position: 'relative',
          zIndex: 10,
        }}
      >
        <div style={{ position: 'relative', width: 240, height: 240, overflow: 'hidden' }}>
          <QRCodeSVG value={mobileUrl} size={240} level="H" />
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              height: 2,
              background: 'var(--primary-500)',
              boxShadow: '0 0 10px 2px var(--primary-400)',
              animation: 'scanLine 3s ease-in-out infinite',
              zIndex: 20,
            }}
          />
        </div>
      </div>
    </div>
  </div>
);
