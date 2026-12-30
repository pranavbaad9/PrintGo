import React, { useState, useEffect } from 'react';
import { api } from '../context/AuthContext';
import { CheckCircle2, AlertTriangle, ExternalLink, Shield, IndianRupee } from 'lucide-react';

export default function Settings() {
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/admin/settings')
      .then((res) => setSettings(res.data.data))
      .catch((err) => setError(err.response?.data?.message || 'Failed to load platform settings.'))
      .finally(() => setLoading(false));
  }, []);

  const StatusPill = ({ ok, okText, failText }) => (
    <span
      className={`badge ${ok ? 'success' : 'danger'}`}
      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '5px 10px' }}
    >
      {ok ? <CheckCircle2 size={13} /> : <AlertTriangle size={13} />}
      {ok ? okText : failText}
    </span>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div className="glass-panel">
        <h1>Platform Settings</h1>
        <p className="subtitle" style={{ marginBottom: '24px' }}>Live runtime configuration and integration health for PrintGo Kiosk.</p>

        {error && (
          <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
            {error}
          </div>
        )}

        {loading ? (
          <p>Loading settings...</p>
        ) : settings && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '16px' }}>
            <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid var(--border)', borderRadius: '12px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
                <Shield size={18} color="var(--accent)" /> Integrations &amp; Identity
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Super Admin</span>
                <span style={{ fontFamily: 'monospace' }}>{settings.superAdminEmail}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Razorpay API</span>
                <StatusPill ok={settings.razorpayConfigured} okText="Configured" failText="Missing" />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Razorpay Webhook</span>
                <StatusPill ok={settings.razorpayWebhookConfigured} okText="Configured" failText="Missing" />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem', gap: '8px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>S3 Storage</span>
                <StatusPill
                  ok={settings.s3Configured}
                  okText={settings.s3Bucket ? `Connected (${settings.s3Bucket})` : 'Connected'}
                  failText="Local Fallback"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Redis Queue</span>
                <StatusPill ok={settings.redisStatus === 'connected'} okText="Connected" failText="Fallback" />
              </div>
            </div>

            <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid var(--border)', borderRadius: '12px', padding: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600 }}>
                <IndianRupee size={18} color="var(--accent)" /> Kiosk Print Rates (Authoritative)
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>B&amp;W Single-Sided</span>
                <strong>₹{settings.pricingRates?.BW_SINGLE_PER_SIDE} / side</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>B&amp;W Double-Sided</span>
                <strong>₹{settings.pricingRates?.BW_DUPLEX_PER_SHEET} / sheet</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Color Print</span>
                <strong>₹{settings.pricingRates?.COLOR_PER_SIDE} / side</strong>
              </div>
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '10px', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                {settings.counts?.companies ?? 0} machine owners · {settings.counts?.machines ?? 0} machines deployed
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="glass-panel">
        <h2 style={{ fontSize: '1.15rem', marginBottom: '14px' }}>Quick Portal Links</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
          {[
            ['Kiosk Customer App', settings?.domains?.app || 'https://app.print-go.co.in'],
            ['Machine Admin Portal', `${settings?.domains?.app || 'https://app.print-go.co.in'}/admin`],
            ['PrintGo Shop Software Admin', 'https://shop.print-go.co.in/admin'],
            ['API Health', `${settings?.domains?.api || 'https://api.print-go.co.in'}/api/health`],
          ].map(([label, href]) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noreferrer"
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(59, 130, 246, 0.12)', color: '#93c5fd', border: '1px solid rgba(59, 130, 246, 0.25)', padding: '9px 14px', borderRadius: '8px', textDecoration: 'none', fontSize: '0.85rem', fontWeight: 500 }}
            >
              {label} <ExternalLink size={14} />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
