import React, { useState, useEffect } from 'react';
import { io } from 'socket.io-client';
import axios from 'axios';
import { WifiOff } from 'lucide-react';
import { Step1Scan } from '../components/kiosk/Step1Scan';
import { Step2Connected } from '../components/kiosk/Step2Connected';
import { Step3Settings } from '../components/kiosk/Step3Settings';
import { Step4Payment } from '../components/kiosk/Step4Payment';
import { Step5Status } from '../components/kiosk/Step5Status';
import { API_URL } from '../config/api';

const KioskView = () => {
  const [sessionId, setSessionId] = useState('');
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(true);
  const [step, setStep] = useState(1);
  const [fileData, setFileData] = useState(null);
  const [settingsData, setSettingsData] = useState(null);
  const [price, setPrice] = useState(0);
  const [jobId, setJobId] = useState(null);
  const [jobStatus, setJobStatus] = useState('');
  const [eta, setEta] = useState(null);
  const [sessionToken, setSessionToken] = useState(null);

  const authHeaders = () => sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {};

  useEffect(() => {
    let isMounted = true;
    let newSocket = null;
    let retryTimer = null;

    // Create a server-side session (P0-006: server generates session code)
    // Support ?machineId=<uuid> (persisted in localStorage) for multi-kiosk routing, or ?machineId=clear to reset.
    const resolveMachineId = () => {
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      try {
        const params = new URLSearchParams(window.location.search);
        const paramId = params.get('machineId');
        if (paramId === 'clear') {
          localStorage.removeItem('printgo_machine_id');
          return null;
        }
        if (paramId && uuidRe.test(paramId.trim())) {
          const clean = paramId.trim();
          localStorage.setItem('printgo_machine_id', clean);
          return clean;
        }
        const stored = localStorage.getItem('printgo_machine_id');
        if (stored && uuidRe.test(stored)) return stored;
      } catch {
        // Ignore storage errors
      }
      return null;
    };

    const acquireSession = async () => {
      if (!isMounted) return;
      try {
        const machineId = resolveMachineId();
        const payload = machineId ? { machineId } : {};
        const res = await axios.post(`${API_URL}/api/auth/session/create`, payload);
        if (!isMounted) return;
        if (res.data.success) {
          const token = res.data.sessionToken;
          const code = res.data.sessionCode;
          setSessionId(code);
          setSessionToken(token);

          newSocket = io(API_URL, {
            transports: ['websocket'],
            auth: { token }
          });
          setSocket(newSocket);

          newSocket.on('connect', () => {
            setIsConnected(true);
            newSocket.emit('join_session', code);
          });
          newSocket.on('disconnect', () => setIsConnected(false));
          newSocket.on('connect_error', () => setIsConnected(false));

          newSocket.on('kiosk_user_connected', () => setStep(prev => prev < 2 ? 2 : prev));
          newSocket.on('kiosk_file_uploaded', (data) => { setFileData(data); setStep(3); });
          newSocket.on('kiosk_settings_updated', ({ settingsData: s, price: p }) => { setSettingsData(s); setPrice(p); });
          newSocket.on('kiosk_payment_initiated', ({ price: p, jobId: j }) => {
            setPrice(p);
            setJobId(j);
            setStep(4);
            newSocket.emit('track_job', j);
          });
          newSocket.on('kiosk_payment_success', ({ jobId: j } = {}) => {
            if (j) setJobId(j);
            setStep(5);
            setJobStatus(prev => prev === 'PRINTING' || prev === 'COMPLETED' ? prev : 'WAITING');
          });
          newSocket.on('job_status_changed', (job) => {
            setJobId((cur) => {
              if (!cur || job.shortId === cur) {
                setJobStatus(job.status);
                if (['WAITING', 'PRINTING', 'COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) setStep(5);
                return job.shortId;
              }
              return cur;
            });
          });
        }
      } catch (err) {
        console.error('Failed to acquire kiosk session. Server might be waking up. Retrying in 5s...', err);
        if (isMounted) {
          retryTimer = setTimeout(acquireSession, 5000);
        }
      }
    };
    acquireSession();

    return () => {
      isMounted = false;
      if (retryTimer) clearTimeout(retryTimer);
      if (newSocket) newSocket.close();
    };
  }, []);

  // Removed Inactivity timer logic as per request

  // Active poller for Step 4 (Waiting for Payment) and Step 5 (Print Progress)
  useEffect(() => {
    if (!jobId || !sessionToken) return;

    if (step === 4) {
      // Actively poll payment verification so Kiosk never hangs if mobile disconnects
      const pollPayment = async () => {
        try {
          const res = await axios.get(`${API_URL}/api/payments/verify/${jobId}`, { headers: authHeaders() });
          if (res.data.success && res.data.job && res.data.job.status !== 'PENDING_PAYMENT') {
            setJobStatus(res.data.job.status);
            setStep(5);
          }
        } catch (e) {
          // Silent catch during polling
        }
      };
      const interval = setInterval(pollPayment, 2500);
      return () => clearInterval(interval);
    }

    if (step === 5) {
      const fetchJob = async () => {
        try {
          const res = await axios.get(`${API_URL}/api/jobs/${jobId}`, { headers: authHeaders() });
          if (res.data.success) {
            setJobStatus(res.data.job.status);
            setEta(res.data.job.eta || null);
          }
        } catch (e) { console.error(e); }
      };
      fetchJob();
      const interval = setInterval(fetchJob, 2000);
      return () => clearInterval(interval);
    }
  }, [step, jobId, sessionToken]);

  const mobileUrl = sessionId ? `${window.location.protocol}//${window.location.host}/m/${sessionId}` : '';

  const formatEta = (seconds) => {
    if (!seconds) return 'calculating...';
    if (seconds < 60) return `${seconds}s`;
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  };

  const renderContent = () => {
    switch (step) {
      case 1:
        return sessionId ? (
          <Step1Scan mobileUrl={mobileUrl} />
        ) : (
          <div className="text-center animate-fade-in py-12">
            <p className="text-lg font-semibold text-muted">Connecting kiosk session...</p>
          </div>
        );
      case 2: return <Step2Connected />;
      case 3: return <Step3Settings fileData={fileData} settingsData={settingsData} price={price} />;
      case 4: return <Step4Payment price={price} jobId={jobId} />;
      case 5: return <Step5Status jobStatus={jobStatus} eta={eta} formatEta={formatEta} />;
      default: return null;
    }
  };

  return (
    <div style={{ height: '100%', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', width: '100%', padding: '0.25rem 0', position: 'relative' }}>
      {!isConnected && (
        <div className="animate-fade-in" style={{ position: 'fixed', top: '1rem', left: '50%', transform: 'translateX(-50%)', background: 'var(--warning-50)', color: 'var(--warning-600)', padding: '0.6rem 1.25rem', borderRadius: 'var(--radius-full)', display: 'flex', alignItems: 'center', gap: '0.6rem', zIndex: 9999, border: '1px solid var(--warning-500)', boxShadow: '0 10px 25px rgba(245, 158, 11, 0.15)' }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--warning-500)', animation: 'pulse 1.5s ease-in-out infinite' }} />
          <span style={{ fontSize: '0.95rem', fontWeight: 600 }}>Connection interrupted. Reconnecting...</span>
        </div>
      )}
      
      {/* Step Indicator */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center', width: '100%', maxWidth: 560, margin: '0 auto 0.75rem', flexShrink: 0 }}>
        {['Scan', 'Connect', 'Settings', 'Pay', 'Print'].map((label, idx) => {
          const s = idx + 1;
          return (
            <React.Fragment key={s}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.25rem', flexShrink: 0, width: 52 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 'bold',
                    fontSize: '0.8125rem',
                    transition: 'all 0.3s ease',
                    width: 30,
                    height: 30,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: step > s ? 'var(--success-500)' : step === s ? 'var(--primary-500)' : 'var(--gray-200)',
                    color: step > s || step === s ? 'white' : 'var(--gray-500)',
                    boxShadow: step === s ? '0 0 0 4px var(--primary-100)' : 'none'
                  }}
                >
                  {step > s ? '✓' : s}
                </div>
                <span style={{ fontSize: '0.7rem', fontWeight: step === s ? 700 : 500, color: step === s ? 'var(--primary-600)' : step > s ? 'var(--success-600)' : 'var(--gray-500)', letterSpacing: '0.01em' }}>
                  {label}
                </span>
              </div>
              {idx < 4 && (
                <div
                  style={{
                    flex: 1,
                    height: 3,
                    margin: '14px 0.25rem 0',
                    borderRadius: 2,
                    transition: 'all 0.5s ease',
                    background: step > s + 1 
                      ? 'var(--success-500)' 
                      : step > s
                      ? 'var(--primary-300)'
                      : 'var(--gray-200)',
                    boxShadow: step > s ? '0 0 8px rgba(99,102,241,0.2)' : 'none'
                  }}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
      
      <div style={{ flex: 1, minHeight: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {renderContent()}
      </div>

      {/* Manual Start Over Button */}
      {step > 1 && (
        <button 
          onClick={() => {
            if (socket) socket.emit('cancel_session', { sessionId });
            setTimeout(() => window.location.reload(), 100);
          }}
          style={{
            position: 'absolute',
            bottom: 8,
            right: 0,
            padding: '0.55rem 1.25rem',
            background: 'white',
            border: '2px solid var(--error-200)',
            borderRadius: 'var(--radius-full)',
            fontWeight: 600,
            fontSize: '0.875rem',
            cursor: 'pointer',
            color: 'var(--error-600)',
            boxShadow: 'var(--shadow-md)',
            transition: 'all 0.2s ease',
            zIndex: 50
          }}
          onMouseOver={(e) => { e.currentTarget.style.background = 'var(--error-50)'; e.currentTarget.style.borderColor = 'var(--error-300)'; }}
          onMouseOut={(e) => { e.currentTarget.style.background = 'white'; e.currentTarget.style.borderColor = 'var(--error-200)'; }}
        >
          Cancel / Start Over
        </button>
      )}
    </div>
  );
};

export default KioskView;
