import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import axios from 'axios';
import { Upload, Settings, CheckCircle, Loader, CreditCard, WifiOff } from 'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StepIndicator } from '../components/mobile/StepIndicator';
import { PDFDocument } from 'pdf-lib';
import forge from 'node-forge';
import { mergeFilesForPrint } from '../utils/duplexPdf';
import { API_URL } from '../config/api';

const MobileView = () => {
  const { sessionId } = useParams();
  const [socket, setSocket] = useState(null);
  const [isConnected, setIsConnected] = useState(true);
  const [step, setStep] = useState(1);
  const [fileData, setFileData] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [isSubmittingSettings, setIsSubmittingSettings] = useState(false);
  const [isInitializingPayment, setIsInitializingPayment] = useState(false);
  const [isVerifyingPayment, setIsVerifyingPayment] = useState(false);
  const [error, setError] = useState('');
  const [price, setPrice] = useState(0);
  const [sessionToken, setSessionToken] = useState(null);
  const [rawFiles, setRawFiles] = useState([]);
  
  // E2E Encryption State
  const [publicKey, setPublicKey] = useState(null);
  const [encryptedKey, setEncryptedKey] = useState(null);
  const [iv, setIv] = useState(null);

  // Helper: returns auth headers for API requests
  const authHeaders = (token = sessionToken) => token ? { Authorization: `Bearer ${token}` } : {};

  const showError = (msg) => {
    setError(msg);
    setTimeout(() => setError(''), 5000);
  };

  const [settings, setSettings] = useState({
    color: 'bw',
    duplex: 'single',
    copies: 1,
    pageRangeType: 'all',
    customRange: '',
    pagesToPrint: 1
  });

  // Check URL parameters and sessionStorage for returning payment redirects
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlJobId = params.get('job_id');
    const urlOrderId = params.get('order_id');
    
    let savedJob = null;
    try {
      savedJob = JSON.parse(sessionStorage.getItem('printgo_pending_job') || 'null');
    } catch (e) {}

    const pendingJobId = urlJobId || savedJob?.jobId || urlOrderId;
    if (pendingJobId) {
      setJobId(pendingJobId);
      if (savedJob?.price) setPrice(savedJob.price);
      setStep(3);
      setIsVerifyingPayment(true);
    }
  }, []);

  // Universal verification function
  const verifyPaymentStatus = async (targetJobId, activeToken = sessionToken, activeSocket = socket) => {
    const idToVerify = targetJobId || jobId;
    if (!idToVerify || !activeToken) return false;
    try {
      const headers = { Authorization: `Bearer ${activeToken}` };
      const verifyRes = await axios.get(`${API_URL}/api/payments/verify/${idToVerify}`, { headers });
      const job = verifyRes.data?.job;
      if (verifyRes.data?.success && job && job.status !== 'PENDING_PAYMENT') {
        if (['WAITING', 'PRINTING', 'COMPLETED'].includes(job.status)) {
          if (activeSocket && sessionId) {
            activeSocket.emit('payment_success', { sessionId, jobId: idToVerify });
          }
          setIsVerifyingPayment(false);
          setStep(4);
          try {
            sessionStorage.removeItem('printgo_pending_job');
            window.history.replaceState({}, document.title, window.location.pathname);
          } catch (e) {}
          return true;
        }

        if (['FAILED', 'CANCELLED', 'REFUNDED'].includes(job.status)) {
          setIsVerifyingPayment(false);
          showError(`Payment ${job.status.toLowerCase()}. Please retry payment or scan a new QR code.`);
          try {
            sessionStorage.removeItem('printgo_pending_job');
            window.history.replaceState({}, document.title, window.location.pathname);
          } catch (e) {}
          return true;
        }
      }
    } catch (err) {
      console.error('Verify payment error:', err);
    }
    return false;
  };

  useEffect(() => {
    let isMounted = true;
    let newSocket = null;
    let redirectPoller = null;

    // Join an existing server-side session (P0-006)
    const acquireSession = async () => {
      try {
        const res = await axios.post(`${API_URL}/api/auth/session/join`, { sessionCode: sessionId });
        if (!isMounted) return;
        if (res.data.success) {
          const token = res.data.sessionToken;
          setSessionToken(token);

          newSocket = io(API_URL, {
            transports: ['websocket'],
            auth: { token }
          });
          setSocket(newSocket);

          newSocket.on('connect', () => {
            setIsConnected(true);
            newSocket.emit('join_session', sessionId);
            newSocket.emit('mobile_connected', sessionId);
          });

          // Fetch the Kiosk's public key for E2E Encryption
          if (res.data.machineId) {
            axios.get(`${API_URL}/api/machines/${res.data.machineId}/public-key`)
              .then(pkRes => {
                if (isMounted && pkRes.data.success) setPublicKey(pkRes.data.publicKey);
              })
              .catch(err => console.error('Failed to fetch Kiosk public key:', err));
          }
          newSocket.on('disconnect', () => setIsConnected(false));
          newSocket.on('connect_error', () => setIsConnected(false));

          newSocket.on('kiosk_payment_success', ({ jobId: j }) => {
            if (j) setJobId(j);
            setIsVerifyingPayment(false);
            setStep(4);
          });
          newSocket.on('session_cancelled', () => {
            showError('Session cancelled by the kiosk. Please scan a new QR code.');
            setStep(1);
          });
          newSocket.on('job_status_changed', (job) => {
            if (['WAITING', 'PRINTING', 'COMPLETED'].includes(job.status)) {
              setIsVerifyingPayment(false);
              setStep(4);
            } else if (['FAILED', 'CANCELLED', 'REFUNDED'].includes(job.status)) {
              setIsVerifyingPayment(false);
              showError(`Job ${job.status.toLowerCase()}. Please check kiosk status.`);
            }
          });

          // Check if we need to verify a pending payment that just completed via redirect
          const params = new URLSearchParams(window.location.search);
          const pendingJob = params.get('job_id') || params.get('order_id');
          if (pendingJob) {
            setIsVerifyingPayment(true);
            setStep(3);
            let attempts = 0;
            redirectPoller = setInterval(async () => {
              attempts++;
              const done = await verifyPaymentStatus(pendingJob, token, newSocket);
              if (done || attempts >= 15) {
                clearInterval(redirectPoller);
                redirectPoller = null;
                if (!done && isMounted) setIsVerifyingPayment(false);
              }
            }, 2000);
          }
        }
      } catch (err) {
        console.error('Failed to join session:', err);
        const errorMsg = err.response?.data?.error || 'Failed to initialize session. Please reload.';
        if (isMounted) showError(errorMsg);
      }
    };
    acquireSession();

    return () => {
      isMounted = false;
      if (redirectPoller) clearInterval(redirectPoller);
      if (newSocket) newSocket.close();
    };
  }, [sessionId]);

  useEffect(() => {
    let interval;
    if (step === 3 && jobId && sessionToken) {
      interval = setInterval(async () => {
        const done = await verifyPaymentStatus(jobId, sessionToken, socket);
        if (done) clearInterval(interval);
      }, 2500);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [step, jobId, sessionToken, socket]);

  useEffect(() => {
    if (!fileData) return;

    const calculateCustomPages = (rangeStr, totalPages) => {
      if (!rangeStr || !rangeStr.trim()) return totalPages;
      const selectedPages = new Set();
      for (const part of rangeStr.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        if (trimmed.includes('-')) {
          const [startStr, endStr] = trimmed.split('-');
          const start = parseInt(startStr.trim(), 10);
          const end = parseInt(endStr.trim(), 10);
          if (!isNaN(start) && !isNaN(end) && start > 0 && start <= totalPages && start <= end) {
            const clampedEnd = Math.min(end, totalPages);
            for (let p = start; p <= clampedEnd; p++) selectedPages.add(p);
          }
        } else {
          const num = parseInt(trimmed, 10);
          if (!isNaN(num) && num > 0 && num <= totalPages) selectedPages.add(num);
        }
      }
      return selectedPages.size > 0 ? selectedPages.size : totalPages;
    };

    const totalPages = fileData.billablePages || fileData.pages || 1;
    const pagesToPrint = settings.pageRangeType === 'custom'
      ? calculateCustomPages(settings.customRange, totalPages)
      : totalPages;

    let calc = 0;
    if (settings.color === 'color') {
      calc = pagesToPrint * settings.copies * 10;
    } else if (settings.duplex === 'double') {
      calc = Math.ceil(pagesToPrint / 2) * settings.copies * 3;
    } else {
      calc = pagesToPrint * settings.copies * 2;
    }

    if (settings.pagesToPrint !== pagesToPrint)
      setSettings(prev => ({ ...prev, pagesToPrint }));
    setPrice(calc);

    if (socket)
      socket.emit('settings_updated', { sessionId, settingsData: { ...settings, pagesToPrint }, price: calc });
  }, [settings.color, settings.duplex, settings.copies, settings.pageRangeType, settings.customRange, fileData, socket]);

  const encryptBufferForKiosk = async (plainBytes, pemPublicKey) => {
    const rawKey = window.crypto.getRandomValues(new Uint8Array(32));
    const rawIv = window.crypto.getRandomValues(new Uint8Array(12));

    const cryptoKey = await window.crypto.subtle.importKey(
      'raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']
    );

    const encryptedBuffer = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: rawIv },
      cryptoKey,
      plainBytes
    );

    const forgePublicKey = forge.pki.publicKeyFromPem(pemPublicKey);
    const rawKeyStr = Array.from(rawKey).map(b => String.fromCharCode(b)).join('');
    const rawIvStr = Array.from(rawIv).map(b => String.fromCharCode(b)).join('');

    const encryptedRawKey = forgePublicKey.encrypt(
      rawKeyStr,
      'RSA-OAEP',
      { md: forge.md.sha256.create(), mgf1: { md: forge.md.sha256.create() } }
    );

    return {
      encryptedBlob: new Blob([encryptedBuffer], { type: 'application/octet-stream' }),
      encryptedKeyB64: forge.util.encode64(encryptedRawKey),
      ivB64: forge.util.encode64(rawIvStr),
    };
  };

  const uploadPreparedPayload = async ({ blob, filename, isEncrypted, claimedPages, blankPages = 0 }) => {
    const formData = new FormData();
    formData.append('file', blob, filename);
    formData.append('isEncrypted', String(isEncrypted));
    formData.append('claimedPages', String(claimedPages));
    formData.append('blankPages', String(blankPages));

    const response = await axios.post(`${API_URL}/api/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data', ...authHeaders() }
    });

    if (!response.data?.success) {
      throw new Error('Upload failed.');
    }

    const uploaded = {
      ...response.data.file,
      originalName: filename,
      billablePages: claimedPages,
      blankPages: response.data.file.blankPages ?? blankPages,
    };
    if (isEncrypted) {
      uploaded.pages = claimedPages;
    }
    return uploaded;
  };

  const isSupportedImageFile = (file) => {
    const lower = file.name.toLowerCase();
    return ['image/png', 'image/jpeg', 'image/jpg'].includes(file.type)
      || lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg');
  };

  const isPdfFile = (file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    const totalSize = files.reduce((acc, file) => acc + file.size, 0);
    if (totalSize > 50 * 1024 * 1024) {
      showError('Total file size exceeds 50MB limit.');
      e.target.value = '';
      return;
    }

    setUploading(true);
    setEncryptedKey(null);
    setIv(null);

    try {
      let payloadToUpload = files[0];
      let claimedPages = 1;
      let blankPages = 0;
      let isEncrypted = false;
      const finalFileName = files.length > 1 ? `Merged_${files.length}_Files.pdf` : files[0].name;

      if (files.length > 1) {
        const allMergeable = files.every(f => isPdfFile(f) || isSupportedImageFile(f));
        if (!allMergeable) {
          throw new Error('Only PDFs, PNGs, and JPGs can be merged together.');
        }

        const merged = await mergeFilesForPrint(files, settings.duplex === 'double');
        const billable = merged.documentPageCounts.reduce((a, b) => a + b, 0);
        claimedPages = billable;
        blankPages = merged.layout.blankPagesInserted;
        payloadToUpload = new Blob([merged.mergedPdfBytes], { type: 'application/pdf' });
        setRawFiles(files);

        if (publicKey) {
          const enc = await encryptBufferForKiosk(merged.mergedPdfBytes, publicKey);
          payloadToUpload = enc.encryptedBlob;
          setEncryptedKey(enc.encryptedKeyB64);
          setIv(enc.ivB64);
          isEncrypted = true;
        }
      } else {
        setRawFiles(files);
        const single = files[0];
        if (isPdfFile(single)) {
          const arrayBuffer = await single.arrayBuffer();
          const pdf = await PDFDocument.load(arrayBuffer);
          claimedPages = pdf.getPageCount();
          if (publicKey) {
            const enc = await encryptBufferForKiosk(new Uint8Array(arrayBuffer), publicKey);
            payloadToUpload = enc.encryptedBlob;
            setEncryptedKey(enc.encryptedKeyB64);
            setIv(enc.ivB64);
            isEncrypted = true;
          }
        } else if (isSupportedImageFile(single) && publicKey) {
          const merged = await mergeFilesForPrint([single], false);
          claimedPages = 1;
          const enc = await encryptBufferForKiosk(merged.mergedPdfBytes, publicKey);
          payloadToUpload = enc.encryptedBlob;
          setEncryptedKey(enc.encryptedKeyB64);
          setIv(enc.ivB64);
          isEncrypted = true;
        }
      }

      const data = await uploadPreparedPayload({
        blob: payloadToUpload,
        filename: finalFileName,
        isEncrypted,
        claimedPages,
        blankPages,
      });
      if (files.length > 1) {
        data.duplexMerged = settings.duplex === 'double';
        if (!isEncrypted) {
          // Unencrypted upload reports physical PDF pages; keep billable count aligned
          data.billablePages = claimedPages;
        }
      }

      setFileData(data);
      if (socket) socket.emit('file_uploaded', { sessionId, fileData: data });
      setStep(2);
    } catch (err) {
      console.error(err);
      if (err.message && /encrypt|password/i.test(err.message)) {
        showError('Password-protected PDFs cannot be processed automatically. Please remove the password and re-upload.');
      } else if (err.message && /Cannot merge|Only PDFs/i.test(err.message)) {
        showError(err.message);
      } else if (err.code === 'ECONNABORTED' || (err.message && err.message.includes('timeout'))) {
        showError('Server is waking up, please try again in a few seconds.');
      } else {
        showError('Upload failed. Please try again.');
      }
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSettingsChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSettings(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : (name === 'copies' ? parseInt(value) : value)
    }));
  };

  const handlePrintSettingsSubmit = async () => {
    const normalizedCustomRange = settings.pageRangeType === 'custom'
      ? (settings.customRange || '').replace(/\s+/g, '')
      : '';

    if (settings.pageRangeType === 'custom' && normalizedCustomRange && !/^[0-9,-]+$/.test(normalizedCustomRange)) {
      showError('Custom page range can only contain numbers, commas, and hyphens (e.g. 1-3, 5).');
      return;
    }

    setIsSubmittingSettings(true);
    try {
      let activeFileData = fileData;
      let activeEncryptedKey = encryptedKey;
      let activeIv = iv;

      // Re-merge with duplex blank-page alignment when switching multiple files to double-sided
      if (rawFiles.length > 1 && settings.duplex === 'double' && fileData && !fileData.duplexMerged) {
        const merged = await mergeFilesForPrint(rawFiles, true);
        if (merged.layout.blankPagesInserted > 0) {
          const billable = merged.documentPageCounts.reduce((a, b) => a + b, 0);
          let blob = new Blob([merged.mergedPdfBytes], { type: 'application/pdf' });
          let isEncrypted = false;
          if (publicKey) {
            const enc = await encryptBufferForKiosk(merged.mergedPdfBytes, publicKey);
            blob = enc.encryptedBlob;
            activeEncryptedKey = enc.encryptedKeyB64;
            activeIv = enc.ivB64;
            isEncrypted = true;
            setEncryptedKey(activeEncryptedKey);
            setIv(activeIv);
          }
          const updated = await uploadPreparedPayload({
            blob,
            filename: fileData.originalName,
            isEncrypted,
            claimedPages: billable,
            blankPages: merged.layout.blankPagesInserted,
          });
          updated.duplexMerged = true;
          updated.billablePages = billable;
          activeFileData = updated;
          setFileData(updated);
          if (socket) socket.emit('file_uploaded', { sessionId, fileData: updated });
        }
      }

      const normalizedSettings = {
        ...settings,
        customRange: normalizedCustomRange || undefined,
      };
      const payload = {
        file: activeFileData,
        settings: normalizedSettings,
        blankPages: activeFileData?.blankPages || 0,
      };
      if (activeEncryptedKey && activeIv) {
        payload.encryptedKey = activeEncryptedKey;
        payload.iv = activeIv;
      }

      const res = await axios.post(`${API_URL}/api/jobs`, payload, { timeout: 15000, headers: authHeaders() });
      if (res.data.success) {
        setJobId(res.data.job.shortId);
        // Use the server-calculated cost as the authoritative price
        const serverCost = res.data.job.cost;
        setPrice(serverCost);
        try {
          sessionStorage.setItem('printgo_pending_job', JSON.stringify({ jobId: res.data.job.shortId, price: serverCost }));
        } catch (e) {}
        if (socket) socket.emit('payment_initiated', { sessionId, price: serverCost, jobId: res.data.job.shortId });
        setStep(3);
      }
    } catch (err) {
      console.error(err);
      if (err.code === 'ECONNABORTED' || (err.message && err.message.includes('timeout'))) {
        showError('Server is waking up, please try again in a few seconds.');
      } else {
        showError(err.response?.data?.error || 'Failed to save settings. Please try again.');
      }
    } finally {
      setIsSubmittingSettings(false);
    }
  };

  const loadRazorpay = () => new Promise((resolve) => {
    if (window.Razorpay) { resolve(true); return; }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

  const handleRazorpayPayment = async () => {
    setIsInitializingPayment(true);
    const loaded = await loadRazorpay();
    if (!loaded || !window.Razorpay) {
      showError('Razorpay SDK failed to load.');
      setIsInitializingPayment(false);
      return;
    }

    try {
      const orderRes = await axios.post(
        `${API_URL}/api/payments/order/${jobId}`,
        { sessionId },
        { timeout: 15000, headers: authHeaders() }
      );

      if (!orderRes.data.success) {
        showError('Failed to create order.');
        setIsInitializingPayment(false);
        return;
      }

      const { orderId, amount, currency, keyId } = orderRes.data;
      const rzp = new window.Razorpay({
        key: keyId,
        amount,
        currency: currency || 'INR',
        name: 'PrintGo',
        description: `Print Job #${jobId}`,
        order_id: orderId,
        theme: { color: '#6366f1' },
        handler: async (response) => {
          setIsInitializingPayment(false);
          setIsVerifyingPayment(true);
          try {
            const verifyRes = await axios.post(
              `${API_URL}/api/payments/verify/${jobId}`,
              {
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              },
              { timeout: 15000, headers: authHeaders() }
            );
            const verifiedJob = verifyRes.data?.job;
            if (verifyRes.data?.success && verifiedJob && ['WAITING', 'PRINTING', 'COMPLETED'].includes(verifiedJob.status)) {
              if (socket && sessionId) {
                socket.emit('payment_success', { sessionId, jobId });
              }
              setIsVerifyingPayment(false);
              setStep(4);
              try {
                sessionStorage.removeItem('printgo_pending_job');
                window.history.replaceState({}, document.title, window.location.pathname);
              } catch (e) {}
              return;
            }
          } catch (verifyErr) {
            console.error('Razorpay verify callback failed, falling back to poll:', verifyErr);
          }
          await verifyPaymentStatus(jobId);
        },
        modal: {
          ondismiss: () => {
            setIsInitializingPayment(false);
            verifyPaymentStatus(jobId);
          },
        },
      });

      rzp.on('payment.failed', (failure) => {
        setIsInitializingPayment(false);
        showError(failure?.error?.description || 'Payment failed or cancelled.');
      });

      rzp.open();
      setIsInitializingPayment(false);
    } catch (err) {
      setIsInitializingPayment(false);
      if (err.code === 'ECONNABORTED' || (err.message && err.message.includes('timeout'))) {
        showError('Server is waking up, please try again in a few seconds.');
      } else {
        showError(err.response?.data?.message || err.response?.data?.error || 'Failed to initialize payment.');
      }
    }
  };

  const renderStep = () => {
    switch (step) {
      case 1:
        return (
          <Card glass className="text-center animate-fade-in mt-4 border-2 border-dashed border-gray-200">
            <div className="py-6">
              <div style={{ display: 'inline-flex', background: 'var(--primary-50)', borderRadius: '50%', padding: '1.25rem', marginBottom: '1.25rem' }}>
                <Upload size={36} style={{ color: 'var(--primary-color)' }} className={uploading ? 'animate-bounce' : ''} />
              </div>
              <h2 className="text-2xl font-bold mb-2">Upload Document</h2>
              <p className="text-muted mb-8 text-sm">Select a file from your phone to print</p>

              {uploading ? (
                <div className="w-full max-w-xs mx-auto animate-scale-in">
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden mb-2 relative">
                    <div className="absolute top-0 left-0 h-full bg-primary-500 rounded-full animate-[pulse_2s_ease-in-out_infinite]" style={{ width: '80%', transition: 'width 0.3s' }}></div>
                  </div>
                  <p className="text-sm font-semibold text-primary-500">Uploading...</p>
                </div>
              ) : (
                <label className="btn btn-primary w-full max-w-xs mx-auto" style={{ display: 'flex', cursor: 'pointer', padding: '1rem', fontSize: '1.05rem', borderRadius: 'var(--radius-lg)' }}>
                  Choose Files
                  <input type="file" multiple accept=".pdf,image/png,image/jpeg,image/jpg,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt" style={{ display: 'none' }} onChange={handleFileUpload} disabled={uploading} />
                </label>
              )}
              
              {!uploading && <p className="text-xs text-muted mt-5 opacity-70">Supports PDFs, Photos, Word, PPT, Excel & Text</p>}
            </div>
          </Card>
        );
      case 2:
        return (
          <Card glass className="animate-fade-in mt-4">
            <div className="flex items-center gap-3 mb-4">
              <div style={{ background: 'var(--primary-50)', borderRadius: 'var(--radius-md)', padding: '6px', display: 'flex' }}>
                <Settings size={20} style={{ color: 'var(--primary-color)' }} />
              </div>
              <h2 className="text-xl font-bold">Print Settings</h2>
            </div>

            <div className="form-group mb-5">
              <label className="form-label mb-2 block">Color Mode</label>
              <div className="grid grid-cols-2 gap-3">
                <div className={`selection-card ${settings.color === 'bw' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, color: 'bw' }))}>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-bold text-sm">Black & White</p>
                      <p className="text-xs text-muted mt-1">₹2 / side</p>
                    </div>
                    {settings.color === 'bw' && <CheckCircle size={16} className="text-primary-500 animate-scale-in" />}
                  </div>
                </div>
                <div className={`selection-card ${settings.color === 'color' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, color: 'color' }))}>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-bold text-sm">Color</p>
                      <p className="text-xs text-muted mt-1">₹10 / side</p>
                    </div>
                    {settings.color === 'color' && <CheckCircle size={16} className="text-primary-500 animate-scale-in" />}
                  </div>
                </div>
              </div>
            </div>

            <div className="form-group mb-5">
              <label className="form-label mb-2 block">Sides</label>
              <div className="grid grid-cols-2 gap-3">
                <div className={`selection-card ${settings.duplex === 'single' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, duplex: 'single' }))}>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-bold text-sm">Single Sided</p>
                    </div>
                    {settings.duplex === 'single' && <CheckCircle size={16} className="text-primary-500 animate-scale-in" />}
                  </div>
                </div>
                <div className={`selection-card ${settings.duplex === 'double' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, duplex: 'double' }))}>
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-bold text-sm">Double Sided</p>
                      <p className="text-xs text-muted mt-1">₹3 / sheet</p>
                    </div>
                    {settings.duplex === 'double' && <CheckCircle size={16} className="text-primary-500 animate-scale-in" />}
                  </div>
                </div>
              </div>
            </div>

            <div className="form-group mb-5">
              <label className="form-label mb-2 block">Copies</label>
              <div className="flex items-center gap-4">
                <button className="btn rounded-full w-12 h-12 flex items-center justify-center text-xl pb-1" onClick={() => setSettings(p => ({ ...p, copies: Math.max(1, p.copies - 1) }))}>−</button>
                <div className="text-2xl font-bold flex-1 text-center">{settings.copies}</div>
                <button className="btn rounded-full w-12 h-12 flex items-center justify-center text-xl pb-1" onClick={() => setSettings(p => ({ ...p, copies: Math.min(100, p.copies + 1) }))}>+</button>
              </div>
            </div>

            <div className="form-group mb-5">
              <label className="form-label mb-2 block">Pages</label>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div className={`selection-card ${settings.pageRangeType === 'all' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, pageRangeType: 'all' }))}>
                  <p className="font-bold text-sm text-center">All ({fileData?.billablePages || fileData?.pages})</p>
                </div>
                <div className={`selection-card ${settings.pageRangeType === 'custom' ? 'selected' : ''}`} onClick={() => setSettings(p => ({ ...p, pageRangeType: 'custom' }))}>
                  <p className="font-bold text-sm text-center">Custom Range</p>
                </div>
              </div>
              {settings.pageRangeType === 'custom' && (
                <input type="text" name="customRange" placeholder="e.g. 1-3, 5" className="form-input animate-slide-up" value={settings.customRange} onChange={handleSettingsChange} />
              )}
            </div>

            <div className="price-card animate-scale-in" style={{ marginTop: '1.5rem', padding: '1.5rem', background: 'var(--primary-gradient)', borderRadius: 'var(--radius-xl)' }}>
              <p className="text-sm opacity-90 font-semibold tracking-wide uppercase mb-1">Total</p>
              <p key={price} className="text-5xl font-extrabold animate-slide-up">₹{price.toFixed(2)}</p>
              <button 
                className="btn w-full font-bold mt-4" 
                style={{ background: 'white', color: 'var(--primary-color)', border: 'none', display: 'flex', justifyContent: 'center', padding: '1rem', borderRadius: 'var(--radius-lg)' }} 
                onClick={handlePrintSettingsSubmit}
                disabled={isSubmittingSettings}
              >
                {isSubmittingSettings ? <><Loader size={20} className="animate-spin mr-2" /> Processing...</> : 'Proceed to Payment'}
              </button>
            </div>
          </Card>
        );
      case 3:
        if (isVerifyingPayment) {
          return (
            <Card glass className="text-center animate-scale-in mt-4 py-8 border-none" style={{ boxShadow: 'var(--shadow-lg)' }}>
              <div style={{ display: 'inline-flex', background: 'var(--primary-50)', borderRadius: '50%', padding: '1.25rem', marginBottom: '1.5rem', border: '1px solid var(--primary-100)' }}>
                <Loader size={40} className="animate-spin text-primary-600" />
              </div>
              <h2 className="text-2xl font-extrabold mb-2" style={{ letterSpacing: '-0.02em' }}>Verifying Payment</h2>
              <p className="text-muted mb-6 font-medium">Confirming transaction with bank/gateway...</p>
              <div className="w-full bg-gray-200 rounded-full h-2 mb-4 overflow-hidden">
                <div className="bg-primary-500 h-2 rounded-full animate-pulse" style={{ width: '80%' }}></div>
              </div>
              <p className="text-xs text-muted">Please keep this window open while we route your print job</p>
            </Card>
          );
        }
        return (
          <Card glass className="text-center animate-scale-in mt-4 py-8 border-none" style={{ boxShadow: 'var(--shadow-lg)' }}>
            <div style={{ display: 'inline-flex', background: 'var(--primary-50)', borderRadius: '50%', padding: '1.25rem', marginBottom: '1.5rem', border: '1px solid var(--primary-100)' }}>
              <CreditCard size={40} style={{ color: 'var(--primary-600)' }} />
            </div>
            <h2 className="text-3xl font-extrabold mb-2" style={{ letterSpacing: '-0.02em' }}>Payment Required</h2>
            <p className="text-muted mb-8 font-medium">Total Amount: <span className="text-2xl text-primary-600 font-extrabold ml-1">₹{price.toFixed(2)}</span></p>

            <Button className="w-full text-lg py-4 rounded-xl font-bold shadow-md" onClick={handleRazorpayPayment} disabled={isInitializingPayment} style={{ display: 'flex', justifyContent: 'center', background: 'var(--primary-gradient)' }}>
              {isInitializingPayment ? <><Loader size={22} className="animate-spin mr-2" /> Loading securely...</> : 'Pay Securely'}
            </Button>
          </Card>
        );
      case 4:
        return (
          <Card glass className="text-center animate-scale-in mt-4 py-10 border-none" style={{ boxShadow: 'var(--shadow-lg)' }}>
            <div className="success-circle" style={{ width: 100, height: 100, marginBottom: '2rem' }}>
              <CheckCircle size={56} style={{ color: 'var(--success-500)' }} />
            </div>
            <h2 className="text-3xl font-extrabold mb-3" style={{ letterSpacing: '-0.02em' }}>Payment Successful</h2>
            <p className="text-lg text-muted font-medium mb-2">Your document is now in the print queue.</p>
            <div className="inline-flex mt-6" style={{ background: 'var(--primary-50)', padding: '0.75rem 1.25rem', borderRadius: 'var(--radius-lg)' }}>
              <p className="font-bold text-sm" style={{ color: 'var(--primary-700)' }}>
                Please check the Kiosk screen
              </p>
            </div>
          </Card>
        );
      default: return null;
    }
  };

  return (
    <div style={{ padding: '1rem', maxWidth: 480, margin: '0 auto', width: '100%', position: 'relative' }}>
      {!isConnected && (
        <div className="animate-slide-up" style={{ position: 'fixed', top: '1rem', left: '1rem', right: '1rem', background: 'var(--warning-50)', border: '1px solid var(--warning-200)', color: 'var(--warning-700)', padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)', display: 'flex', alignItems: 'center', gap: '0.75rem', zIndex: 100, boxShadow: 'var(--shadow-md)' }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--warning-500)', animation: 'pulse 1.5s ease-in-out infinite', flexShrink: 0 }} />
          <span style={{ fontSize: '0.9rem', fontWeight: 600 }}>Connection interrupted. Reconnecting...</span>
        </div>
      )}
      {error && (
        <div className="animate-fade-in" style={{ background: '#FEE2E2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '0.75rem 1rem', borderRadius: 'var(--radius-md)', marginBottom: '1rem', fontSize: '0.875rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span style={{ fontWeight: 600 }}>Error:</span> {error}
        </div>
      )}
      <StepIndicator step={step} />
      {renderStep()}
    </div>
  );
};

export default MobileView;
