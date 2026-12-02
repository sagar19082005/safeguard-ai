/**
 * Create Account / Sign Up Page — Register new safety officers and organizations.
 */

import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  User,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import InputField from "../components/InputField";

export default function Register() {
  const { user, register } = useAuth();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    organization: "",
    full_name: "",
    email: "",
    password: "",
    confirm_password: "",
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  // If already authenticated, redirect to dashboard
  if (user) {
    return <Navigate to="/" replace />;
  }

  const updateField = (key) => (e) => {
    const val = e.target.value;
    setForm((prev) => ({ ...prev, [key]: val }));
    if (error) setError("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    // Validate password match
    if (form.password !== form.confirm_password) {
      setError("Passwords do not match. Please ensure both password fields match.");
      return;
    }

    if (form.password.length < 8) {
      setError("Password must contain at least 8 characters.");
      return;
    }

    setBusy(true);

    try {
      await register({
        organization: form.organization.trim() || undefined,
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        password: form.password,
        confirm_password: form.confirm_password,
      });

      setSuccess(true);
      setTimeout(() => {
        navigate("/");
      }, 1000);
    } catch (err) {
      setError(err.message || "Failed to create account. Please check your information.");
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
            Zero Hardware Friction
          </span>
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink">
            Deploy automated safety compliance in under 5 minutes.
          </h1>
          <p className="leading-relaxed text-muted text-sm">
            Connect any existing IP camera, mobile feed, or CCTV stream to detect PPE compliance, trigger instant incident escalation, and maintain audit-proof safety logs.
          </p>

          <div className="space-y-2 pt-4 border-t border-line text-xs text-muted">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-ok shrink-0" />
              <span>Multi-zone PPE policy management &amp; camera mapping</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-ok shrink-0" />
              <span>Real-time detection for safety helmets and safety vests</span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-ok shrink-0" />
              <span>Live incident alerts with captured frame evidence</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-muted">
          Already trusted across industrial fabrication, warehouses, and energy facilities.
        </p>
      </section>

      {/* ── Right Registration Form Panel ── */}
      <section className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm space-y-6">
          <div className="space-y-1">
            <h2 className="text-2xl font-bold tracking-tight text-ink">Create Account</h2>
            <p className="text-sm text-muted">
              Register as a safety officer or organization administrator.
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

          {success && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-ok/30 bg-ok/10 p-3.5 text-xs text-ok animate-in fade-in"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>Account created successfully! Preparing your dashboard...</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <InputField
              id="organization"
              label="Organization / Company Name"
              placeholder="e.g. Apex Industrial Works"
              value={form.organization}
              onChange={updateField("organization")}
              autoFocus
            />

            <InputField
              id="full_name"
              label="Your Full Name"
              placeholder="e.g. Sarah Connor"
              value={form.full_name}
              onChange={updateField("full_name")}
              required
            />

            <InputField
              id="email"
              label="Work Email Address"
              type="email"
              placeholder="name@company.com"
              autoComplete="username"
              value={form.email}
              onChange={updateField("email")}
              required
            />

            <InputField
              id="password"
              label="Password (min. 8 characters)"
              type="password"
              placeholder="••••••••••••"
              minLength={8}
              autoComplete="new-password"
              value={form.password}
              onChange={updateField("password")}
              required
            />

            <InputField
              id="confirm_password"
              label="Confirm Password"
              type="password"
              placeholder="••••••••••••"
              minLength={8}
              autoComplete="new-password"
              value={form.confirm_password}
              onChange={updateField("confirm_password")}
              required
            />

            <button type="submit" className="btn w-full py-2.5 gap-2 mt-2" disabled={busy || success}>
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating Account...
                </>
              ) : (
                <>
                  Create Account
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          {/* Navigation to Sign In */}
          <div className="border-t border-line pt-4 text-center text-sm">
            <span className="text-muted">Already have an account? </span>
            <Link
              to="/login"
              className="font-semibold text-accent hover:underline inline-flex items-center gap-1"
            >
              Sign In
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
