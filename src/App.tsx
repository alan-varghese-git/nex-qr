import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Header from './components/layout/Header';
import AnimatedBackground from './components/layout/AnimatedBackground';
import QRGenerator from './components/generator/QRGenerator';
import QRScanner from './components/scanner/QRScanner';
import History from './components/history/History';
import RedirectHandler from './components/RedirectHandler';
import Auth from './pages/Auth';
import Dashboard from './pages/Dashboard';
import Settings from './pages/Settings';
import Admin from './pages/Admin';
import Viewer from './pages/Viewer';
import NearbyDevices from './components/discovery/NearbyDevices';
import { AuthProvider } from './contexts/AuthProvider';
import { useAuth } from './contexts/AuthContext';
import { GoogleOAuthProvider } from '@react-oauth/google';

const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
};

function App() {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';

  const appContent = (
    <AuthProvider>
      <Router>
        <div className="relative min-h-screen bg-transparent text-foreground">
          <AnimatedBackground />
          <Header />
          <main className="relative z-10 container mx-auto px-4 py-8">
            <Routes>
              <Route path="/" element={<QRGenerator />} />
              <Route path="/scan" element={<QRScanner />} />
              <Route path="/history" element={<History />} />
              <Route path="/login" element={<Auth />} />
              <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/admin" element={<ProtectedRoute><Admin /></ProtectedRoute>} />
              <Route path="/view" element={<Viewer />} />
              <Route path="/nearby" element={<NearbyDevices />} />
              <Route path="/:shortId" element={<RedirectHandler />} />
            </Routes>
          </main>
        </div>
      </Router>
    </AuthProvider>
  );

  if (!clientId) {
    return appContent;
  }

  return (
    <GoogleOAuthProvider clientId={clientId}>
      {appContent}
    </GoogleOAuthProvider>
  );
}

export default App;
