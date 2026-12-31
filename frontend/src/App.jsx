import React, { Suspense, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import { Loader } from 'lucide-react';

const KioskView = React.lazy(() => import('./pages/KioskView'));
const MobileView = React.lazy(() => import('./pages/MobileView'));
const AdminDashboard = React.lazy(() => import('./pages/AdminDashboard'));
const ContactUs = React.lazy(() => import('./pages/ContactUs'));
const Terms = React.lazy(() => import('./pages/Terms'));
const Refunds = React.lazy(() => import('./pages/Refunds'));

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(error, info) {
    console.error('ErrorBoundary:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', marginTop: '15vh' }}>
          <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⚠️</div>
          <h2 style={{ marginBottom: '0.5rem', fontSize: '1.5rem' }}>Something went wrong</h2>
          <p style={{ color: 'var(--text-muted)', marginBottom: '1.5rem' }}>
            The application encountered an unexpected error.
          </p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const LoadingFallback = () => (
  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '50vh', gap: '1rem' }}>
    <Loader size={32} className="animate-spin" style={{ color: 'var(--primary-color)' }} />
    <p className="text-muted text-sm">Loading...</p>
  </div>
);

const ROUTE_SEO = {
  '/': {
    title: 'PrintGo — Smart Self-Service Printing Kiosk | Scan, Upload, Print',
    description:
      "PrintGo — Scan, Upload, Print. India's smartest self-service printing kiosk. Scan the QR code, upload PDFs from your phone, pay via UPI, and print instantly.",
    canonical: 'https://app.print-go.co.in/',
    robots: 'index, follow',
  },
  '/kiosk': {
    title: 'PrintGo — Smart Self-Service Printing Kiosk | Scan, Upload, Print',
    description:
      "PrintGo — Scan, Upload, Print. India's smartest self-service printing kiosk. Scan the QR code, upload PDFs from your phone, pay via UPI, and print instantly.",
    canonical: 'https://app.print-go.co.in/',
    robots: 'index, follow',
  },
  '/contact': {
    title: 'Contact Us | PrintGo Kiosk',
    description: 'Contact PrintGo support for kiosk assistance, machine inquiries, or print job help.',
    canonical: 'https://app.print-go.co.in/contact',
    robots: 'index, follow',
  },
  '/terms': {
    title: 'Terms & Conditions | PrintGo Kiosk',
    description: 'Terms and conditions for using PrintGo self-service printing kiosks.',
    canonical: 'https://app.print-go.co.in/terms',
    robots: 'index, follow',
  },
  '/refunds': {
    title: 'Refunds & Cancellations | PrintGo Kiosk',
    description: 'Refund and cancellation policy for failed or incomplete PrintGo kiosk print jobs.',
    canonical: 'https://app.print-go.co.in/refunds',
    robots: 'index, follow',
  },
};

function setMetaTag(selector, attrName, attrValue, content) {
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

const AppLayout = ({ children }) => {
  const location = useLocation();
  const isAdmin = location.pathname.startsWith('/admin');
  const isMobile = location.pathname.startsWith('/m/');
  const isKiosk = location.pathname === '/' || location.pathname === '/kiosk';

  useEffect(() => {
    const path = location.pathname;
    if (path.startsWith('/admin')) {
      document.title = 'Machine Admin Portal | PrintGo';
      setMetaTag('meta[name="robots"]', 'name', 'robots', 'noindex, nofollow');
      return;
    }
    if (path.startsWith('/m/')) {
      document.title = 'Upload & Print | PrintGo Kiosk';
      setMetaTag('meta[name="robots"]', 'name', 'robots', 'noindex, nofollow');
      return;
    }

    const seo = ROUTE_SEO[path] || ROUTE_SEO['/'];
    document.title = seo.title;
    setMetaTag('meta[name="description"]', 'name', 'description', seo.description);
    setMetaTag('meta[name="robots"]', 'name', 'robots', seo.robots);
    let canonical = document.querySelector('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', seo.canonical);
  }, [location.pathname]);

  return (
    <div
      className={isKiosk ? 'container kiosk-shell' : 'container'}
      style={isMobile ? { padding: 0, maxWidth: '100%' } : {}}
    >
      <header className="app-header" style={isMobile ? { padding: '0.75rem 1rem' } : {}}>
        <Link 
          to={isMobile ? "#" : "/kiosk"} 
          className="logo" 
          style={{ textDecoration: 'none', pointerEvents: isMobile ? 'none' : 'auto' }}
        >
          <img
            src="/favicon.png"
            alt="PrintGo"
            style={{ width: 34, height: 34, borderRadius: 9, objectFit: 'contain' }}
          />
          <span style={{ color: 'var(--text-main)' }}>
            Print<span style={{ color: 'var(--primary-color)' }}>Go</span>
          </span>
          {isMobile && (
            <span style={{ 
              fontSize: '0.65rem', 
              background: 'var(--primary-50)', 
              color: 'var(--primary-600)', 
              padding: '2px 8px', 
              borderRadius: 'var(--radius-full)',
              fontWeight: 600,
              letterSpacing: '0.02em'
            }}>
              MOBILE
            </span>
          )}
        </Link>
        {!isAdmin && !isMobile && (
          <Link
            to="/admin"
            className="btn"
            style={{ fontSize: '0.8125rem', padding: '0.5rem 1rem', textDecoration: 'none' }}
          >
            Admin
          </Link>
        )}
      </header>

      <main className="main-content" style={isMobile ? { padding: 0 } : {}}>
        {children}
      </main>

      <footer style={{
        textAlign: 'center',
        padding: '1rem 0',
        marginTop: 'auto',
        display: 'flex',
        justifyContent: 'center',
        flexWrap: 'wrap',
        gap: '0.25rem',
        borderTop: '1px solid var(--gray-100)'
      }}>
        <Link to="/contact">Contact Us</Link>
        <Link to="/terms">Terms & Conditions</Link>
        <Link to="/refunds">Refunds & Cancellations</Link>
      </footer>
    </div>
  );
};

const App = () => {
  return (
    <Router>
      <AppLayout>
        <ErrorBoundary>
          <Suspense fallback={<LoadingFallback />}>
            <Routes>
              <Route path="/" element={<KioskView />} />
              <Route path="/kiosk" element={<KioskView />} />
              <Route path="/m/:sessionId" element={<MobileView />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/contact" element={<ContactUs />} />
              <Route path="/terms" element={<Terms />} />
              <Route path="/refunds" element={<Refunds />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </AppLayout>
    </Router>
  );
};

export default App;
