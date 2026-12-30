import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../context/AuthContext';
import { Plus, X, XCircle, CreditCard } from 'lucide-react';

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

export default function Subscriptions() {
  const [plans, setPlans] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [machines, setMachines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [showPlanModal, setShowPlanModal] = useState(false);
  const [showSubModal, setShowSubModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  const [planForm, setPlanForm] = useState({ name: '', price: '', billingType: 'MONTHLY' });
  const [subForm, setSubForm] = useState({ machineId: '', planId: '', billingType: 'MONTHLY' });

  const fetchData = useCallback(async () => {
    try {
      const [pRes, sRes, mRes] = await Promise.all([
        api.get('/subscriptions/plans'),
        api.get('/subscriptions'),
        api.get('/admin/machines'),
      ]);
      const loadedPlans = pRes.data.plans || [];
      const loadedMachines = mRes.data.data.machines || [];
      setPlans(loadedPlans);
      setSubscriptions(sRes.data.subscriptions || []);
      setMachines(loadedMachines);
      setSubForm((prev) => ({
        machineId: prev.machineId || loadedMachines[0]?.id || '',
        planId: prev.planId || loadedPlans[0]?.id || '',
        billingType: prev.billingType || loadedPlans[0]?.billingType || 'MONTHLY',
      }));
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || 'Failed to load subscriptions.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreatePlan = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      await api.post('/subscriptions/plans', {
        name: planForm.name.trim(),
        price: Number(planForm.price),
        billingType: planForm.billingType,
      });
      setShowPlanModal(false);
      setPlanForm({ name: '', price: '', billingType: 'MONTHLY' });
      setBanner({ type: 'success', text: 'Plan created successfully.' });
      await fetchData();
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || 'Failed to create plan.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignSubscription = async (e) => {
    e.preventDefault();
    setFormError('');
    setSubmitting(true);
    try {
      await api.post('/subscriptions', {
        machineId: subForm.machineId,
        planId: subForm.planId,
        billingType: subForm.billingType,
      });
      setShowSubModal(false);
      setBanner({ type: 'success', text: 'Subscription assigned and machine activated.' });
      await fetchData();
    } catch (err) {
      setFormError(err.response?.data?.message || err.response?.data?.error || 'Failed to assign subscription.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (sub) => {
    if (!window.confirm(`Cancel subscription for "${sub.machine?.name || 'machine'}"? This will suspend the machine.`)) return;
    setBanner(null);
    try {
      await api.post(`/subscriptions/${sub.id}/cancel`);
      setBanner({ type: 'success', text: 'Subscription cancelled and machine suspended.' });
      await fetchData();
    } catch (err) {
      setBanner({ type: 'error', text: err.response?.data?.message || 'Failed to cancel subscription.' });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div className="glass-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h1>Subscriptions &amp; Plans</h1>
            <p className="subtitle" style={{ marginBottom: 0 }}>Manage SaaS plans for kiosk buyers and track machine renewals.</p>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => { setFormError(''); setShowPlanModal(true); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.08)', color: 'white', border: '1px solid var(--border)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}
            >
              <Plus size={16} /> New Plan
            </button>
            <button
              type="button"
              disabled={machines.length === 0 || plans.length === 0}
              onClick={() => { setFormError(''); setShowSubModal(true); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, opacity: (machines.length === 0 || plans.length === 0) ? 0.5 : 1 }}
            >
              <CreditCard size={16} /> Assign Plan
            </button>
          </div>
        </div>

        {banner && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: banner.type === 'error' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)', color: banner.type === 'error' ? '#f87171' : '#34d399', padding: '10px 14px', borderRadius: '8px', marginBottom: '16px', fontSize: '0.875rem' }}>
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer' }}><X size={16} /></button>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
          {plans.map((p) => (
            <div key={p.id} style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid var(--border)', borderRadius: '12px', padding: '18px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontWeight: 600 }}>{p.name}</span>
                <span className="badge" style={{ background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa' }}>{p.billingType}</span>
              </div>
              <div style={{ fontSize: '1.6rem', fontWeight: 700 }}>₹{Number(p.price).toLocaleString()}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="glass-panel">
        <h2 style={{ fontSize: '1.2rem', marginBottom: '16px' }}>Machine Subscriptions</h2>
        <div className="table-container">
          {loading ? (
            <p>Loading subscriptions...</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Machine</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Start Date</th>
                  <th>Expiry Date</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((sub) => (
                  <tr key={sub.id}>
                    <td style={{ fontWeight: 600 }}>{sub.machine?.name || sub.machineId}</td>
                    <td>{sub.plan?.name || 'Plan'} (₹{Number(sub.plan?.price || 0).toLocaleString()})</td>
                    <td>
                      <span className={`badge ${sub.status === 'ACTIVE' ? 'success' : 'danger'}`}>{sub.status}</span>
                    </td>
                    <td>{new Date(sub.startDate).toLocaleDateString()}</td>
                    <td>{new Date(sub.expiryDate).toLocaleDateString()}</td>
                    <td>
                      {sub.status === 'ACTIVE' ? (
                        <button
                          type="button"
                          onClick={() => handleCancel(sub)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', border: '1px solid rgba(239, 68, 68, 0.25)', padding: '5px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.78rem' }}
                        >
                          <XCircle size={13} /> Cancel
                        </button>
                      ) : '—'}
                    </td>
                  </tr>
                ))}
                {subscriptions.length === 0 && (
                  <tr>
                    <td colSpan="6" style={{ textAlign: 'center', padding: '24px', color: 'var(--text-secondary)' }}>
                      No machine subscriptions yet. Click &ldquo;Assign Plan&rdquo; to activate a kiosk plan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {showPlanModal && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '420px' }}>
            <button type="button" onClick={() => setShowPlanModal(false)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '12px' }}>Create Subscription Plan</h2>
            {formError && <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>{formError}</div>}
            <form onSubmit={handleCreatePlan} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Plan Name *</label>
                <input required value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} placeholder="e.g. Campus Enterprise" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Price (₹) *</label>
                <input required type="number" min="1" value={planForm.price} onChange={(e) => setPlanForm({ ...planForm, price: e.target.value })} placeholder="999" style={inputStyle} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Billing Cycle</label>
                <select value={planForm.billingType} onChange={(e) => setPlanForm({ ...planForm, billingType: e.target.value })} style={inputStyle}>
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="YEARLY">YEARLY</option>
                  <option value="LIFETIME">LIFETIME</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setShowPlanModal(false)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>{submitting ? 'Saving...' : 'Create Plan'}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {showSubModal && createPortal(
        <div className="modal-backdrop">
          <div className="modal-card" style={{ maxWidth: '440px' }}>
            <button type="button" onClick={() => setShowSubModal(false)} style={{ position: 'absolute', top: '16px', right: '16px', background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <X size={20} />
            </button>
            <h2 style={{ marginBottom: '12px' }}>Assign Subscription to Machine</h2>
            {formError && <div style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#f87171', padding: '10px 12px', borderRadius: '8px', marginBottom: '14px', fontSize: '0.85rem' }}>{formError}</div>}
            <form onSubmit={handleAssignSubscription} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Machine *</label>
                <select required value={subForm.machineId} onChange={(e) => setSubForm({ ...subForm, machineId: e.target.value })} style={inputStyle}>
                  {machines.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.location || 'No location'})</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Plan *</label>
                <select required value={subForm.planId} onChange={(e) => setSubForm({ ...subForm, planId: e.target.value })} style={inputStyle}>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.name} — ₹{p.price}</option>)}
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px' }}>Duration</label>
                <select value={subForm.billingType} onChange={(e) => setSubForm({ ...subForm, billingType: e.target.value })} style={inputStyle}>
                  <option value="MONTHLY">MONTHLY (+1 month)</option>
                  <option value="YEARLY">YEARLY (+1 year)</option>
                  <option value="LIFETIME">LIFETIME (+100 years)</option>
                </select>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setShowSubModal(false)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '9px 14px', borderRadius: '8px', cursor: 'pointer' }}>Cancel</button>
                <button type="submit" disabled={submitting} style={{ background: 'var(--accent)', color: 'white', border: 'none', padding: '9px 16px', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>{submitting ? 'Assigning...' : 'Assign & Activate'}</button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
