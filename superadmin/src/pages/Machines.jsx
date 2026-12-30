import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../context/AuthContext';
import { Key, Copy, Check, Plus, X, Edit2, Trash2, Link2 } from 'lucide-react';

const KIOSK_BASE_URL = 'https://app.print-go.co.in';

const inputStyle = {
  width: '100%',
  background: 'rgba(15, 23, 42, 0.7)',
  border: '1px solid var(--border)',
  borderRadius: '8px',
  padding: '10px 12px',
  color: 'white',
  outline: 'none',
  fontSize: '0.9rem',
};

export default function Machines() {
  const [machines, setMachines] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [companyId, setCompanyId] = useState('__NEW__');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [status, setStatus] = useState('ACTIVE');
  const [editTarget, setEditTarget] = useState(null);
  const [editName, setEditName] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState(null);
  const [createdResult, setCreatedResult] = useState(null);
  const [copiedId, setCopiedId] = useState('');

  const fetchData = useCallback(async () => {
    try {
      const [mRes, cRes] = await Promise.all([
        api.get('/admin/machines'),
        api.get('/admin/companies'),
      ]);
      setMachines(mRes.data.data.machines || []);
      setCompanies(cRes.data.data.companies || []);
    } catch (error) {
      console.error('Failed to fetch machines', error);
      setBanner({ type: 'error', text: error.response?.data?.message || 'Failed to load machines.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const copyText = async (id, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleProvision = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        location: location.trim(),
        status,
      };
      if (companyId === '__NEW__') {
        payload.adminEmail = adminEmail.trim().toLowerCase();
        if (adminPassword.trim()) payload.adminPassword = adminPassword.trim();
      } else {
        payload.companyId = companyId || null;
      }

      const res = await api.post('/machines', payload);
      setCreatedResult({
        machine: res.data.machine,
        adminCredentials: res.data.adminCredentials || null,
      });
      setShowAdd(false);
      setName('');
      setLocation('');
      setCompanyId('__NEW__');
      setAdminEmail('');
      setAdminPassword('');
      setStatus('ACTIVE');
      setBanner({ type: 'success', text: `Provisioned machine "${res.data.machine.name}".` });
      await fetchData();
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || err.message || 'Failed to provision machine');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (machine) => {
    setFormError('');
    setEditTarget(machine);
    setEditName(machine.name || '');
    setEditLocation(machine.location || '');
  };

  const handleEditSave = async (e) => {
    e.preventDefault();
    if (!editTarget) return;
    setFormError('');
    setSubmitting(true);
    try {
      await api.put(`/machines/${editTarget.id}`, {
        name: editName.trim(),
        location: editLocation.trim(),
      });
      setBanner({ type: 'success', text: `Updated "${editName.trim()}".` });
      setEditTarget(null);
      await fetchData();
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || 'Failed to update machine');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignCompany = async (machineId, nextCompanyId) => {
    setBanner(null);
    try {
      await api.put(`/machines/${machineId}`, { companyId: nextCompanyId || null });
      setBanner({ type: 'success', text: 'Updated machine company assignment.' });
      await fetchData();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || err.response?.data?.error || 'Failed to reassign company' });
    }
  };

  const handleToggleStatus = async (machineId, currentStatus) => {
    setBanner(null);
    const nextStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      await api.put(`/machines/${machineId}`, { status: nextStatus });
      setBanner({ type: 'success', text: `Machine status set to ${nextStatus}.` });
      await fetchData();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || err.response?.data?.error || 'Failed to update machine status' });
    }
  };

  const handleDelete = async (machine) => {
    if (!window.confirm(`Delete machine "${machine.name}"? This cannot be undone.`)) {
      return;
    }
    setBanner(null);
    try {
      await api.delete(`/machines/${machine.id}`);
      setBanner({ type: 'success', text: `Deleted machine "${machine.name}".` });
      await fetchData();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || err.response?.data?.error || 'Failed to delete machine.' });
    }
  };

  const getStatusBadge = (st) => {
    switch (st) {
      case 'ACTIVE': return <span className="badge success">ACTIVE</span>;
      case 'SUSPENDED': return <span className="badge danger">SUSPENDED</span>;
      case 'INACTIVE': return <span className="badge" style={{ background: 'rgba(255,255,255,0.1)', color: '#94a3b8' }}>INACTIVE</span>;
      case 'MAINTENANCE': return <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' }}>MAINTENANCE</span>;
      default: return <span className="badge">{st}</span>;
    }
  };

  const getHealthBadge = (health) => {
    if (health === 'ONLINE' || health === 'OK') return <span className="badge success">Online</span>;
    if (health === 'PAPER_OUT') return <span className="badge" style={{ background: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b' }}>Paper Out</span>;
    if (health === 'ERROR' || health === 'OFFLINE') return <span className="badge danger">{health}</span>;
    return <span className="badge" style={{ background: 'rgba(255,255,255,0.08)', color: '#94a3b8' }}>{health || 'UNKNOWN'}</span>;
  };

  return (
    <div className="glass-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h1>Machines</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Provision kiosks with unique per-machine admin logins, Kiosk URLs, and Raspberry Pi secret keys.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setFormError(''); setShowAdd(true); }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--accent)', color: 'white', border: 'none', padding: '10px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: '600' }}
        >
          <Plus size={16} /> Provision Machine
        </button>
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

      <div className="table-container">
        {loading ? (
          <p>Loading machines...</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Machine</th>
                <th>Assigned Company</th>
                <th>Kiosk URL</th>
                <th>Secret Key</th>
                <th>Status</th>
                <th>Health</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {machines.map(machine => {
                const kioskUrl = `${KIOSK_BASE_URL}/?machineId=${machine.id}`;
                return (
                  <tr key={machine.id}>
                    <td>
                      <div style={{ fontWeight: '600' }}>{machine.name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{machine.location || 'Unknown'}</div>
                    </td>
                    <td>
                      <select
                        value={machine.companyId || ''}
                        onChange={e => handleAssignCompany(machine.id, e.target.value)}
                        style={{ background: '#0f172a', border: '1px solid var(--border)', color: 'white', borderRadius: '6px', padding: '6px 8px', fontSize: '0.8rem', minWidth: '140px' }}
                      >
                        <option value="">Unassigned</option>
                        {companies.map(c => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => copyText(`url_${machine.id}`, kioskUrl)}
                        title={kioskUrl}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(59, 130, 246, 0.12)', border: '1px solid rgba(59, 130, 246, 0.25)', color: '#93c5fd', borderRadius: '6px', padding: '5px 8px', cursor: 'pointer', fontSize: '0.75rem' }}
                      >
                        {copiedId === `url_${machine.id}` ? <Check size={12} color="#4ade80" /> : <Link2 size={12} />}
                        {copiedId === `url_${machine.id}` ? 'Copied!' : 'Copy Kiosk URL'}
                      </button>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', color: 'var(--accent)' }}>
                        <Key size={14} />
                        <span>{machine.machineKey.substring(0, 8)}...</span>
                        <button
                          type="button"
                          onClick={() => copyText(`key_${machine.id}`, machine.machineKey)}
                          title="Copy full machine key"
                          style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: 'white', borderRadius: '4px', padding: '4px 6px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                        >
                          {copiedId === `key_${machine.id}` ? <Check size={12} color="#4ade80" /> : <Copy size={12} />}
                        </button>
                      </div>
                    </td>
                    <td>{getStatusBadge(machine.status)}</td>
                    <td>{getHealthBadge(machine.healthStatus)}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => openEdit(machine)}
                          title="Edit name and location"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.08)', color: 'white', border: '1px solid var(--border)', padding: '5px 8px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.75rem' }}
                        >
                          <Edit2 size={12} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(machine.id, machine.status)}
                          style={{
                            background: machine.status === 'ACTIVE' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                            color: machine.status === 'ACTIVE' ? '#fbbf24' : '#34d399',
                            border: 'none',
                            padding: '5px 9px',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                          }}
                        >
                          {machine.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(machine)}
                          title="Delete machine"
                          style={{ display: 'inline-flex', alignItems: 'center', background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.25)', padding: '5px 8px', borderRadius: '6px', cursor: 'pointer' }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {machines.length === 0 && (
                <tr>
                  <td colSpan="7" style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>No machines provisioned.</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {showAdd && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '480px' }}>
            <button type="button" onClick={() => setShowAdd(false)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '6px' }}>Provision New Kiosk</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '20px' }}>
              Generates a unique <code>MACHINE_KEY</code>, Kiosk URL, and optionally creates a dedicated Machine Admin login.
            </p>
            {formError && (
              <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>
                {formError}
              </div>
            )}
            <form onSubmit={handleProvision} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Name *</label>
                <input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Library Kiosk 01" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Location *</label>
                <input required value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Main Building Ground Floor" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Admin Assignment</label>
                <select value={companyId} onChange={e => setCompanyId(e.target.value)} style={inputStyle}>
                  <option value="__NEW__">Create new dedicated Machine Admin</option>
                  <option value="">Unassigned (assign later)</option>
                  {companies.map(c => (
                    <option key={c.id} value={c.id}>Existing: {c.name} ({c.contactEmail})</option>
                  ))}
                </select>
              </div>
              {companyId === '__NEW__' && (
                <>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Admin Email * (unique per machine)</label>
                    <input required type="email" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="kiosk1-admin@example.com" style={inputStyle} />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Admin Password (optional — leave blank to auto-generate)</label>
                    <input type="text" minLength={6} value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="Unique password (min 6 chars)" style={inputStyle} />
                    <p style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                      Cannot match Super Admin email/password or any other machine admin&apos;s credentials.
                    </p>
                  </div>
                </>
              )}
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Initial Status</label>
                <select value={status} onChange={e => setStatus(e.target.value)} style={inputStyle}>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" onClick={() => setShowAdd(false)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>
                  Cancel
                </button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: submitting ? 'not-allowed' : 'pointer', fontWeight: 600 }}>
                  {submitting ? 'Provisioning...' : 'Provision Machine'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {editTarget && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '420px' }}>
            <button type="button" onClick={() => setEditTarget(null)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '6px' }}>Edit Machine</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '18px' }}>
              Update display name and installation location.
            </p>
            {formError && (
              <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>
                {formError}
              </div>
            )}
            <form onSubmit={handleEditSave} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Name *</label>
                <input required value={editName} onChange={e => setEditName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Location *</label>
                <input required value={editLocation} onChange={e => setEditLocation(e.target.value)} style={inputStyle} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setEditTarget(null)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>
                  Cancel
                </button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: submitting ? 'not-allowed' : 'pointer', fontWeight: 600 }}>
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {createdResult && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '520px' }}>
            <h2 style={{ marginBottom: '6px' }}>Kiosk Provisioned</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '16px' }}>
              Copy these details now for <strong>{createdResult.machine.name}</strong>. Passwords are shown only once.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
              {[
                ['Kiosk URL (open on kiosk screen)', `${KIOSK_BASE_URL}/?machineId=${createdResult.machine.id}`, 'created_kiosk_url'],
                ['Raspberry Pi MACHINE_KEY', createdResult.machine.machineKey, 'created_key'],
                ...(createdResult.adminCredentials
                  ? [
                      ['Machine Admin Login URL', 'https://app.print-go.co.in/admin', 'created_url'],
                      ['Machine Admin Email', createdResult.adminCredentials.email, 'created_email'],
                      ['Machine Admin Password', createdResult.adminCredentials.password, 'created_pass'],
                    ]
                  : []),
              ].map(([label, val, id]) => (
                <div key={id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', background: 'rgba(15,23,42,0.7)', border: '1px solid var(--border)', borderRadius: '8px', padding: '10px 12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{label}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.82rem', wordBreak: 'break-all', color: id === 'created_key' || id === 'created_kiosk_url' ? 'var(--accent)' : 'white' }}>
                      {val}
                    </div>
                  </div>
                  <button type="button" onClick={() => copyText(id, val)} style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: 'white', borderRadius: '6px', padding: '6px 8px', cursor: 'pointer', flexShrink: 0 }}>
                    {copiedId === id ? <Check size={14} color="#4ade80" /> : <Copy size={14} />}
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setCreatedResult(null)} style={{ width: '100%', background: 'var(--accent)', color: 'white', border: 'none', padding: '10px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
              Done
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
