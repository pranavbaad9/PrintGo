import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { api } from '../context/AuthContext';
import { Download, RefreshCw, MessageCircle, Trash2, Search, X } from 'lucide-react';

const STATUS_OPTIONS = [
  { value: 'NEW', label: 'New', color: '#60a5fa', bg: 'rgba(59,130,246,0.16)' },
  { value: 'CONTACTED', label: 'Contacted', color: '#facc15', bg: 'rgba(250,204,21,0.14)' },
  { value: 'DEMO_DONE', label: 'Demo Done', color: '#c084fc', bg: 'rgba(192,132,252,0.16)' },
  { value: 'CONVERTED', label: 'Converted', color: '#34d399', bg: 'rgba(16,185,129,0.16)' },
  { value: 'CLOSED', label: 'Closed', color: '#94a3b8', bg: 'rgba(148,163,184,0.14)' },
];

const INTEREST_LABELS = {
  KIOSK: 'Kiosk Machine',
  SHOP_SOFTWARE: 'Shop Software',
  BOTH: 'Both / Dist.',
};

const LOCATION_LABELS = {
  COLLEGE_HOSTEL: 'College / Hostel',
  COURT_BANK: 'Court / Bank',
  PRINT_SHOP: 'Print Shop',
  OTHER: 'Other',
};

function buildWaFollowUpUrl(lead) {
  const digits = String(lead.whatsapp || '').replace(/\D/g, '');
  const full = digits.length === 10 ? `91${digits}` : digits;
  const interestText =
    lead.interest === 'SHOP_SOFTWARE'
      ? 'PrintGo Shop Software'
      : lead.interest === 'BOTH'
        ? 'PrintGo Kiosk & Shop Software'
        : 'PrintGo Self-Print Kiosk';
  const msg = `Hi ${lead.name}! Thanks for your PrintGo enquiry (${interestText} · ${lead.city}). Sharing the complete details, pricing & demo below:`;
  return `https://wa.me/${full}?text=${encodeURIComponent(msg)}`;
}

const selectStyle = {
  background: 'rgba(15, 23, 42, 0.85)',
  border: '1px solid var(--border)',
  borderRadius: '8px',
  padding: '8px 10px',
  color: 'white',
  fontSize: '0.84rem',
  outline: 'none',
};

export default function Enquiries() {
  const [enquiries, setEnquiries] = useState([]);
  const [counts, setCounts] = useState({ total: 0, newCount: 0, kioskCount: 0, shopCount: 0 });
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [interestFilter, setInterestFilter] = useState('');
  const [search, setSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [banner, setBanner] = useState(null);

  const fetchEnquiries = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (statusFilter) params.status = statusFilter;
      if (interestFilter) params.interest = interestFilter;
      const res = await api.get('/admin/enquiries', { params });
      setEnquiries(res.data?.data?.enquiries || []);
      setCounts(res.data?.data?.counts || { total: 0, newCount: 0, kioskCount: 0, shopCount: 0 });
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || 'Failed to load enquiries.' });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, interestFilter]);

  useEffect(() => {
    fetchEnquiries();
  }, [fetchEnquiries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return enquiries;
    return enquiries.filter((item) =>
      `${item.name} ${item.whatsapp} ${item.city} ${item.notes || ''}`.toLowerCase().includes(q)
    );
  }, [enquiries, search]);

  const handleStatusChange = async (id, nextStatus) => {
    try {
      await api.patch(`/admin/enquiries/${id}`, { status: nextStatus });
      setEnquiries((prev) => prev.map((e) => (e.id === id ? { ...e, status: nextStatus } : e)));
      await fetchEnquiries();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || 'Failed to update status.' });
    }
  };

  const handleDelete = async (lead) => {
    if (!window.confirm(`Delete enquiry from "${lead.name}" (${lead.whatsapp})?`)) return;
    try {
      await api.delete(`/admin/enquiries/${lead.id}`);
      setBanner({ type: 'success', text: `Deleted enquiry from "${lead.name}".` });
      await fetchEnquiries();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || 'Failed to delete enquiry.' });
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await api.get('/admin/enquiries/export.csv', { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `printgo-leads-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setBanner({ type: 'error', text: 'Failed to export CSV.' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="glass-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h1>Leads &amp; Enquiries</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Submissions from <a href="https://print-go.co.in/enquiry" target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>print-go.co.in/enquiry</a> with 1-click WhatsApp follow-up.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={fetchEnquiries}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.06)', color: 'white', border: '1px solid var(--border)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >
            <RefreshCw size={15} /> Refresh
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={exporting}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >
            <Download size={15} /> {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        {[
          { label: 'Total Leads', val: counts.total, color: '#e2e8f0' },
          { label: 'New / Uncontacted', val: counts.newCount, color: '#60a5fa' },
          { label: 'Kiosk Interest', val: counts.kioskCount, color: '#c084fc' },
          { label: 'Shop Software', val: counts.shopCount, color: '#34d399' },
        ].map((k) => (
          <div key={k.label} style={{ background: 'rgba(15,23,42,0.55)', border: '1px solid var(--border)', borderRadius: '12px', padding: '14px 16px' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{k.label}</div>
            <div style={{ fontSize: '1.6rem', fontWeight: 800, color: k.color, marginTop: '4px' }}>{k.val}</div>
          </div>
        ))}
      </div>

      {banner && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            background: banner.type === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)',
            color: banner.type === 'error' ? '#f87171' : '#34d399',
            border: `1px solid ${banner.type === 'error' ? 'rgba(239, 68, 68, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
            padding: '10px 14px',
            borderRadius: '8px',
            marginBottom: '16px',
            fontSize: '0.875rem',
          }}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer' }}>
            <X size={16} />
          </button>
        </div>
      )}

      {/* Filters */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: '320px' }}>
          <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, city..."
            style={{ ...selectStyle, width: '100%', paddingLeft: '32px' }}
          />
        </div>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={selectStyle}>
          <option value="">All Statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
        <select value={interestFilter} onChange={(e) => setInterestFilter(e.target.value)} style={selectStyle}>
          <option value="">All Products</option>
          <option value="KIOSK">Kiosk Machine</option>
          <option value="SHOP_SOFTWARE">Shop Software</option>
          <option value="BOTH">Both / Distribution</option>
        </select>
      </div>

      <div className="table-container">
        {loading ? (
          <p>Loading enquiries...</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Lead</th>
                <th>City</th>
                <th>Interest &amp; Location</th>
                <th>Submitted</th>
                <th>Status</th>
                <th>Follow-Up</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => {
                const stMeta = STATUS_OPTIONS.find((s) => s.value === lead.status) || STATUS_OPTIONS[0];
                return (
                  <tr key={lead.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{lead.name}</div>
                      <div style={{ fontSize: '0.8rem', fontFamily: 'monospace', color: 'var(--text-secondary)' }}>+91 {lead.whatsapp}</div>
                      {lead.notes && (
                        <div style={{ fontSize: '0.76rem', color: '#cbd5e1', marginTop: '3px', maxWidth: '240px' }}>{lead.notes}</div>
                      )}
                    </td>
                    <td>{lead.city}</td>
                    <td>
                      <span style={{ display: 'inline-block', padding: '3px 8px', borderRadius: '6px', background: 'rgba(124,58,237,0.18)', color: '#c4b5fd', fontSize: '0.76rem', fontWeight: 600 }}>
                        {INTEREST_LABELS[lead.interest] || lead.interest}
                      </span>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                        {LOCATION_LABELS[lead.locationType] || lead.locationType}
                      </div>
                    </td>
                    <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                      {new Date(lead.createdAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td>
                      <select
                        value={lead.status}
                        onChange={(e) => handleStatusChange(lead.id, e.target.value)}
                        style={{
                          ...selectStyle,
                          padding: '5px 8px',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          color: stMeta.color,
                          background: stMeta.bg,
                          borderColor: 'transparent',
                        }}
                      >
                        {STATUS_OPTIONS.map((s) => (
                          <option key={s.value} value={s.value} style={{ background: '#0f172a', color: 'white' }}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <a
                          href={buildWaFollowUpUrl(lead)}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            background: 'rgba(22,163,74,0.2)',
                            color: '#4ade80',
                            border: '1px solid rgba(22,163,74,0.4)',
                            padding: '6px 10px',
                            borderRadius: '7px',
                            fontSize: '0.8rem',
                            fontWeight: 600,
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <MessageCircle size={14} /> WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => handleDelete(lead)}
                          title="Delete enquiry"
                          style={{ display: 'inline-flex', alignItems: 'center', background: 'rgba(239,68,68,0.12)', color: '#f87171', border: '1px solid rgba(239,68,68,0.25)', padding: '6px 8px', borderRadius: '7px', cursor: 'pointer' }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '28px', color: 'var(--text-secondary)' }}>
                    No enquiries yet. Share <code>https://print-go.co.in/enquiry</code> in Instagram DMs to start collecting leads!
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
