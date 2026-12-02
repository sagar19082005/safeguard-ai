/**
 * Sign In Page — Secure authentication for registered users.
 */

import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { AlertCircle, ArrowRight, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import InputField from "../components/InputField";

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // If already authenticated, redirect to dashboard
  if (user) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      await login(email, password);
      navigate("/");
    } catch (err) {
      setError(err.message || "Invalid email or password. Please verify your credentials.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_0.9fr]">
      {/* ── Left Branding Panel ── */}
      <section className="hidden flex-col justify-between border-r border-line bg-gradient-to-br from-surface via-surface to-bg p-12 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="rounded-lg bg-accent/10 p-2 text-accent">
            <ShieldCheck className="h-6 w-6" strokeWidth={2} />
          </div>
          <span className="text-lg font-bold tracking-tight text-ink">SafeGuard AI</span>
        </div>

        <div className="max-w-md space-y-4">
          <span className="inline-block rounded-full bg-accent/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent">
            Enterprise Industrial Safety
          </span>
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink">
            Real-time visual monitoring for occupational compliance.
          </h1>
          <p className="leading-relaxed text-muted text-sm">
            Automated computer vision detection for safety helmets and high-visibility vests across monitored workplace zones.
          </p>

          <div className="grid grid-cols-2 gap-3 pt-4 border-t border-line text-xs">
            <div>
              <p className="font-semibold text-ink">Instant Telemetry</p>
              <p className="text-muted">Sub-second event detection overlays</p>
            </div>
            <div>
              <p className="font-semibold text-ink">Auditable Logs</p>
              <p className="text-muted">High-resolution infraction evidence</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-muted">
          Protected by enterprise-grade cryptographic token authentication.
        </p>
      </section>

      {/* ── Right Form Panel ── */}
      <section className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-1">
            <h2 className="text-2xl font-bold tracking-tight text-ink">Sign In</h2>
            <p className="text-sm text-muted">
              Enter your corporate credentials to access the safety console.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-bad/30 bg-bad/10 p-3.5 text-xs text-bad animate-in fade-in"
            >
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <InputField
              id="email"
              label="Work Email Address"
              type="email"
              placeholder="name@company.com"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm font-medium text-ink">Password</span>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <input
                id="password"
                name="password"
                type="password"
                placeholder="••••••••••••"
                autoComplete="current-password"
                className="field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn w-full py-2.5 gap-2" disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Authenticating...
                </>
              ) : (
                <>
                  Sign In
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {/* Navigation to Create Account */}
          <div className="border-t border-line pt-4 text-center text-sm">
            <span className="text-muted">Don't have an account? </span>
            <Link
              to="/register"
              className="font-semibold text-accent hover:underline inline-flex items-center gap-1"
            >
              Create Account
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
