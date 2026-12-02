import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import Dashboard from "./pages/Dashboard";
import LiveMonitoring from "./pages/LiveMonitoring";
import ImageAnalysis from "./pages/ImageAnalysis";
import VideoAnalysis from "./pages/VideoAnalysis";
import MobileCamera from "./pages/MobileCamera";
import Alerts from "./pages/Alerts";
import Cameras from "./pages/Cameras";
import Zones from "./pages/Zones";
import Reports from "./pages/Reports";
import Settings from "./pages/Settings";
import ErrorBoundary from "./components/ErrorBoundary";

/**
 * Protected route wrapper — redirects unauthenticated users to /login.
 */
function Protected() {
  const { user, ready } = useAuth();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
          <p className="mt-3 text-sm text-muted">Loading SafeGuard AI...</p>
        </div>
      </div>
    );
  }

  return user ? <Layout /> : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ErrorBoundary>
          <Routes>
            {/* Public Authentication & Mobile Streaming Routes */}
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/mobile-camera" element={<MobileCamera />} />

            {/* Protected Application Routes */}
            <Route element={<Protected />}>
              <Route index element={<Dashboard />} />
              <Route path="/live" element={<LiveMonitoring />} />
              <Route path="/alerts" element={<Alerts />} />
              <Route path="/analysis/image" element={<ImageAnalysis />} />
              <Route path="/analysis/video" element={<VideoAnalysis />} />
              <Route path="/cameras" element={<Cameras />} />
              <Route path="/zones" element={<Zones />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/settings" element={<Settings />} />

              {/* Legacy route redirects */}
              <Route path="/locations" element={<Navigate to="/zones" replace />} />
              <Route path="/rules" element={<Navigate to="/zones" replace />} />
              <Route path="/violations" element={<Navigate to="/alerts" replace />} />
            </Route>

            {/* Catch-all fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  );
}
