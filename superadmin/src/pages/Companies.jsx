import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../context/AuthContext';
import { Users, MonitorSmartphone, X, Copy, Check, KeyRound, Plus, Trash2 } from 'lucide-react';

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

export default function Companies() {
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [banner, setBanner] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');
  const [credentials, setCredentials] = useState(null);
  const [copiedField, setCopiedField] = useState('');

  const fetchCompanies = useCallback(async () => {
    try {
      const res = await api.get('/admin/companies');
      setCompanies(res.data.data.companies || []);
    } catch (error) {
      console.error('Failed to fetch companies', error);
      setBanner({ type: 'error', text: error.response?.data?.message || 'Failed to load companies.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCompanies();
  }, [fetchCompanies]);

  const copyText = async (label, value) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField(''), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        contactEmail: contactEmail.trim().toLowerCase(),
      };
      if (contactPhone.trim()) payload.contactPhone = contactPhone.trim();
      if (password.trim()) payload.password = password.trim();

      const res = await api.post('/companies', payload);
      setCredentials({
        title: 'Machine Buyer / Admin Account Created',
        companyName: res.data.company?.name || payload.name,
        email: res.data.user?.email || payload.contactEmail,
        password: res.data.defaultPassword,
      });
      setShowAdd(false);
      setName('');
      setContactEmail('');
      setContactPhone('');
      setPassword('');
      setBanner({ type: 'success', text: `Created company "${payload.name}".` });
      await fetchCompanies();
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || err.message || 'Failed to create company');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    setFormError('');
    setSubmitting(true);
    try {
      const payload = resetPasswordInput.trim() ? { password: resetPasswordInput.trim() } : {};
      const res = await api.post(`/companies/${resetTarget.id}/reset-password`, payload);
      setCredentials({
        title: 'Machine Admin Password Reset',
        companyName: res.data.companyName || resetTarget.name,
        email: res.data.email,
        password: res.data.password,
      });
      setResetTarget(null);
      setResetPasswordInput('');
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || err.message || 'Failed to reset password');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (company) => {
    if (!window.confirm(`Delete company "${company.name}"? Assigned machines will be unassigned and company admin logins will be removed.`)) {
      return;
    }
    setBanner(null);
    try {
      await api.delete(`/companies/${company.id}`);
      setBanner({ type: 'success', text: `Deleted company "${company.name}".` });
      await fetchCompanies();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || err.response?.data?.error || 'Failed to delete company.' });
    }
  };

  return (
    <div className="glass-panel">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <h1>Companies &amp; Machine Admins</h1>
          <p className="subtitle" style={{ marginBottom: 0 }}>
            Create buyer/maintainer accounts for <span style={{ color: 'var(--accent)' }}>app.print-go.co.in/admin</span>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { setFormError(''); setShowAdd(true); }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--accent)', color: 'white', border: 'none', padding: '10px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: '600' }}
        >
          <Plus size={16} /> Add Company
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
          <p>Loading companies...</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Company Name</th>
                <th>Machine Admin Login</th>
                <th>Staff / Users</th>
                <th>Kiosks</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {companies.map(company => (
                <tr key={company.id}>
                  <td style={{ fontWeight: '600' }}>{company.name}</td>
                  <td>
                    <div>{company.contactEmail}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{company.contactPhone || 'No phone'}</div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Users size={16} color="var(--text-secondary)" />
                      {company._count?.users ?? 0}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <MonitorSmartphone size={16} color="var(--text-secondary)" />
                      {company._count?.machines ?? 0}
                    </div>
                  </td>
                  <td>{new Date(company.createdAt).toLocaleDateString()}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={() => { setFormError(''); setResetPasswordInput(''); setResetTarget(company); }}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', border: '1px solid rgba(59, 130, 246, 0.3)', padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 500 }}
                      >
                        <KeyRound size={14} /> Reset Password
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(company)}
                        title="Delete company"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.25)', padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 500 }}
                      >
                        <Trash2 size={14} /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {companies.length === 0 && (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: '28px', color: 'var(--text-secondary)' }}>
                    No machine buyer / franchisee companies yet. Click &ldquo;Add Company&rdquo; to create one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      {showAdd && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '460px' }}>
            <button type="button" onClick={() => setShowAdd(false)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '6px' }}>Add Company &amp; Machine Admin</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '20px' }}>
              Creates a unique <code>FRANCHISEE</code> login for the machine buyer or maintainer. Email and password cannot match Super Admin or any other machine admin.
            </p>
            {formError && (
              <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>
                {formError}
              </div>
            )}
            <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Company / Buyer Name *</label>
                <input required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Campus Xerox Hub" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine Admin Email *</label>
                <input required type="email" value={contactEmail} onChange={e => setContactEmail(e.target.value)} placeholder="owner@example.com" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Phone (optional)</label>
                <input value={contactPhone} onChange={e => setContactPhone(e.target.value)} placeholder="+91 98xxxxxxxx" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Initial Password (optional — leave blank to auto-generate)</label>
                <input type="text" minLength={6} value={password} onChange={e => setPassword(e.target.value)} placeholder="Min 6 characters or leave blank" style={inputStyle} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button type="button" onClick={() => setShowAdd(false)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>
                  Cancel
                </button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: submitting ? 'not-allowed' : 'pointer', fontWeight: 600 }}>
                  {submitting ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {resetTarget && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '420px' }}>
            <button type="button" onClick={() => setResetTarget(null)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '6px' }}>Reset Password</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '18px' }}>
              {resetTarget.name} ({resetTarget.contactEmail}) — must be unique and cannot match Super Admin or any other machine admin password.
            </p>
            {formError && (
              <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>
                {formError}
              </div>
            )}
            <form onSubmit={handleResetPassword} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>New Password (optional — leave blank to auto-generate)</label>
                <input type="text" minLength={6} value={resetPasswordInput} onChange={e => setResetPasswordInput(e.target.value)} placeholder="Min 6 characters or leave blank" style={inputStyle} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setResetTarget(null)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>
                  Cancel
                </button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: submitting ? 'not-allowed' : 'pointer', fontWeight: 600 }}>
                  {submitting ? 'Updating...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {credentials && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '460px' }}>
            <h2 style={{ marginBottom: '6px' }}>{credentials.title}</h2>
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '16px' }}>
              Share these credentials privately with <strong>{credentials.companyName}</strong>. The password is shown only once.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
              {[
                ['Login URL', 'https://app.print-go.co.in/admin'],
                ['Email', credentials.email],
                ['Password', credentials.password],
              ].map(([label, val]) => (
                <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', background: 'rgba(15,23,42,0.7)', border: '1px solid var(--border)', borderRadius: '8px', padding: '10px 12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{label}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.88rem', wordBreak: 'break-all' }}>{val}</div>
                  </div>
                  <button type="button" onClick={() => copyText(label, val)} style={{ background: 'rgba(255,255,255,0.08)', border: 'none', color: 'white', borderRadius: '6px', padding: '6px 8px', cursor: 'pointer', flexShrink: 0 }}>
                    {copiedField === label ? <Check size={14} color="#4ade80" /> : <Copy size={14} />}
                  </button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setCredentials(null)} style={{ width: '100%', background: 'var(--accent)', color: 'white', border: 'none', padding: '10px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
              Done
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
