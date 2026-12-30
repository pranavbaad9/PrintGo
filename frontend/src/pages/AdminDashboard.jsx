import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { RefreshCw, Download } from 'lucide-react';
import { io } from 'socket.io-client';
import { AdminLogin } from '../components/admin/AdminLogin';
import { DashboardStats } from '../components/admin/DashboardStats';
import { LivePrintQueue } from '../components/admin/LivePrintQueue';
import { AuditHistory } from '../components/admin/AuditHistory';
import { MachinesList } from '../components/admin/MachinesList';
import { TelemetryDashboard } from '../components/admin/TelemetryDashboard';
import { API_URL } from '../config/api';

const AdminDashboard = () => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authError, setAuthError] = useState('');
  const [userRole, setUserRole] = useState(null);
  const [companyName, setCompanyName] = useState('');
  const [jobs, setJobs] = useState([]);
  const [machines, setMachines] = useState([]);
  const [printerStatus, setPrinterStatus] = useState({ isError: false, message: 'Online' });
  const [telemetryHistory, setTelemetryHistory] = useState([]);

  useEffect(() => {
    const token = localStorage.getItem('adminToken');
    if (token) {
      axios.defaults.headers.common['Authorization'] = `Bearer ${token}`;
      verifyToken();
    }
  }, []);

  const verifyToken = async () => {
    try {
      const res = await axios.get(`${API_URL}/api/auth/me`);
      const role = res.data.user.role;
      if (role === 'SUPERADMIN') {
        localStorage.removeItem('adminToken');
        delete axios.defaults.headers.common['Authorization'];
        setIsAuthenticated(false);
        setUserRole(null);
        setCompanyName('');
        setAuthError('Super Admin accounts cannot sign in here. Use admin.print-go.co.in for Super Admin, or sign in with a dedicated Machine Admin account.');
        return;
      }
      setIsAuthenticated(true);
      setUserRole(role);
      setCompanyName(res.data.user.company?.name || '');

      if (role === 'FRANCHISEE' || role === 'STAFF') {
        fetchJobs();
        fetchMachines(role);
      }
    } catch (err) {
      setIsAuthenticated(false);
      localStorage.removeItem('adminToken');
      delete axios.defaults.headers.common['Authorization'];
    }
  };

  const handleLogin = async (email, password) => {
    setAuthError('');
    try {
      const response = await axios.post(`${API_URL}/api/auth/login`, { email, password });
      if (response.data.success) {
        const role = response.data.user.role;
        if (role === 'SUPERADMIN') {
          localStorage.removeItem('adminToken');
          delete axios.defaults.headers.common['Authorization'];
          setIsAuthenticated(false);
          setUserRole(null);
          setCompanyName('');
          setAuthError('Super Admin accounts cannot sign in here. Use admin.print-go.co.in for Super Admin, or sign in with a dedicated Machine Admin account.');
          return;
        }
        localStorage.setItem('adminToken', response.data.token);
        axios.defaults.headers.common['Authorization'] = `Bearer ${response.data.token}`;
        setIsAuthenticated(true);
        setUserRole(role);
        setCompanyName(response.data.user.company?.name || '');

        if (role === 'FRANCHISEE' || role === 'STAFF') {
          fetchJobs();
          fetchMachines(role);
        }
      }
    } catch (err) {
      setAuthError(err.response?.data?.message || err.response?.data?.error || 'Login failed');
    }
  };

  const fetchJobs = async () => {
    try {
      const response = await axios.get(`${API_URL}/api/jobs`);
      if (response.data.success) setJobs(response.data.jobs);
    } catch (err) { console.error('Failed to fetch jobs', err); }
  };

  const fetchMachines = async (role = userRole) => {
    try {
      const endpoint = role === 'SUPERADMIN' ? '/api/machines' : '/api/machines/my-machines';
      const response = await axios.get(`${API_URL}${endpoint}`);
      if (response.data.success) setMachines(response.data.machines);
    } catch (err) { console.error('Failed to fetch machines', err); }
  };

  const handleExportCsv = async () => {
    try {
      const response = await axios.get(`${API_URL}/api/jobs/export/csv`, { responseType: 'blob' });
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `printgo_jobs_${new Date().toISOString().slice(0, 10)}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export CSV', err);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('adminToken');
    delete axios.defaults.headers.common['Authorization'];
    setIsAuthenticated(false);
    setUserRole(null);
    setCompanyName('');
    setJobs([]);
    setMachines([]);
  };

  const toggleMachineStatus = async (id, currentStatus) => {
    try {
      const newStatus = currentStatus === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
      await axios.put(`${API_URL}/api/machines/${id}`, { status: newStatus });
      fetchMachines();
    } catch (err) { console.error('Failed to toggle machine status', err); }
  };

  useEffect(() => {
    if (!isAuthenticated) return;
    fetchJobs();

    const token = localStorage.getItem('adminToken');
    const socket = io(API_URL, { 
      transports: ['websocket'],
      auth: { token }
    });
    
    socket.on('job_status_changed', (updatedJob) => {
      setJobs(prev => {
        const exists = prev.find(j => j.id === updatedJob.id);
        if (exists) return prev.map(j => j.id === updatedJob.id ? updatedJob : j);
        return [updatedJob, ...prev];
      });
    });

    socket.on('printer_status_update', (status) => {
      setPrinterStatus({ isError: status.isError, message: status.errorMessage || 'Online' });
      
      if (status.telemetry) {
        setTelemetryHistory(prev => {
          const now = new Date();
          const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          const memVal = parseFloat(status.telemetry.memoryUsage) || 0;
          
          const newPoint = {
            ...status,
            time: timeLabel,
            memVal
          };
          
          // Keep last 30 data points (approx 15 minutes if polling every 30s)
          const updated = [...prev, newPoint];
          if (updated.length > 30) return updated.slice(updated.length - 30);
          return updated;
        });
      }
    });

    return () => socket.disconnect();
  }, [isAuthenticated]);

  const handleStatusChange = async (id, status) => {
    try { 
      const job = jobs.find(j => j.id === id || j.shortId === id);
      const targetId = job?.shortId || id;
      await axios.put(`${API_URL}/api/jobs/${targetId}/status`, { status }); 
      fetchJobs();
    }
    catch (err) { console.error('Failed to change status', err); }
  };

  if (!isAuthenticated) {
    return <AdminLogin onLogin={handleLogin} authError={authError} />;
  }

  const queue = jobs.filter(j => j.status === 'WAITING' || j.status === 'PRINTING');

  return (
    <div style={{ maxWidth: 1200, margin: '0 auto', width: '100%', padding: '1rem' }}>
      {/* Header */}
      <div className="flex justify-between items-center mb-6" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <h2 className="text-2xl font-bold">
            {companyName
              ? `Machine Admin — ${companyName}`
              : 'Machine Admin Dashboard'}
          </h2>
          {printerStatus.isError ? (
             <p className="text-sm font-medium" style={{ color: 'var(--error-500)' }}>⚠️ Printer Status: {printerStatus.message}</p>
          ) : (
             <p className="text-sm font-medium" style={{ color: 'var(--success-500)' }}>✅ Printer Status: Online</p>
          )}
        </div>
        <div className="flex gap-2">
          <button className="btn" onClick={() => { fetchJobs(); fetchMachines(); }}>
            <RefreshCw size={16} /> Refresh
          </button>
          <button className="btn" onClick={handleExportCsv} style={{ background: 'var(--success-50)', color: 'var(--success-600)' }}>
            <Download size={16} /> Export CSV
          </button>
          <button className="btn" style={{ background: 'var(--error-50)', color: 'var(--error-600)' }} onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>

      <DashboardStats jobs={jobs} machines={machines} />
      
      <TelemetryDashboard history={telemetryHistory} />

      <div className="grid-2">
        <LivePrintQueue queue={queue} onStatusChange={handleStatusChange} />
        <AuditHistory jobs={jobs} />
      </div>

      <MachinesList 
        machines={machines} 
        onToggleMachineStatus={toggleMachineStatus} 
      />
    </div>
  );
};

export default AdminDashboard;
