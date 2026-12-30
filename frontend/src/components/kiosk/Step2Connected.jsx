import React from 'react';
import { Smartphone, CheckCircle } from 'lucide-react';

export const Step2Connected = () => (
  <div className="text-center animate-scale-in" style={{ maxWidth: 500, margin: '0 auto' }}>
    <div style={{ position: 'relative', display: 'inline-block', marginBottom: '1.25rem' }}>
      <div
        style={{
          position: 'absolute',
          inset: -20,
          background: 'var(--success-50)',
          borderRadius: '50%',
          animation: 'pulse 2s ease-out infinite',
        }}
      />
      <div
        className="success-circle"
        style={{ width: 88, height: 88, margin: '0 auto', background: 'var(--success-50)', position: 'relative', zIndex: 10 }}
      >
        <Smartphone size={36} style={{ color: 'var(--success-600)' }} />
      </div>
      <div
        className="animate-scale-in"
        style={{
          position: 'absolute',
          top: -8,
          right: -8,
          zIndex: 20,
          background: 'white',
          borderRadius: '50%',
          padding: 2,
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <CheckCircle size={28} style={{ color: 'var(--success-500)' }} />
      </div>
    </div>

    <h1 className="text-4xl font-extrabold" style={{ marginBottom: '0.6rem', letterSpacing: '-0.03em' }}>
      Device Connected
    </h1>
    <p className="text-lg text-muted mb-6">Your phone is securely connected to PrintGo</p>

    <div
      className="flex items-center justify-center gap-3 animate-slide-up"
      style={{
        color: 'var(--success-600)',
        background: 'var(--success-50)',
        padding: '0.65rem 1.35rem',
        borderRadius: 'var(--radius-full)',
        display: 'inline-flex',
        border: '1px solid var(--success-200)',
      }}
    >
      <div style={{ width: 9, height: 9, borderRadius: '50%', background: 'var(--success-500)' }} />
      <p className="text-sm font-semibold">Waiting for document upload...</p>
    </div>
  </div>
);
