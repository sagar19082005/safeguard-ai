/**
 * Password Recovery Page — Reset password with verification code.
 */

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import InputField from "../components/InputField";

export default function ForgotPassword() {
  const { forgotPassword, resetPassword } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState(1); // 1 = request code, 2 = set new password
  const [email, setEmail] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [codeNotice, setCodeNotice] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleRequestCode = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      const res = await forgotPassword(email.trim());
      setCodeNotice(
        res.reset_code
          ? `Development-only recovery code: ${res.reset_code}`
          : "If the address exists, a recovery code has been sent to that email."
      );
      if (res.reset_code) setResetCode(res.reset_code);
      setStep(2);
    } catch (err) {
      setError(err.message || "Unable to find account with this email address.");
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError("");

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }

    setBusy(true);

    try {
      await resetPassword({
        email: email.trim(),
        reset_code: resetCode.trim(),
        new_password: newPassword,
        confirm_password: confirmPassword,
      });

      setSuccess(true);
      setTimeout(() => {
        navigate("/login");
      }, 2000);
    } catch (err) {
      setError(err.message || "Failed to reset password. Please check your reset code.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-6 bg-gradient-to-br from-surface via-surface to-bg">
      <div className="w-full max-w-md space-y-6 rounded-xl border border-line bg-surface p-8 shadow-sm">
        {/* Header */}
        <div className="flex items-center gap-2.5 mb-2">
          <div className="rounded-lg bg-accent/10 p-2 text-accent">
            <ShieldCheck className="h-5 w-5" strokeWidth={2} />
          </div>
          <span className="text-base font-bold tracking-tight text-ink">SafeGuard AI</span>
        </div>

        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-ink">
            {step === 1 ? "Password Recovery" : "Set New Password"}
          </h1>
          <p className="text-xs text-muted">
            {step === 1
              ? "Enter your registered work email to receive a secure recovery code."
              : "Enter your verification code and choose a new secure password."}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-bad/30 bg-bad/10 p-3 text-xs text-bad animate-in fade-in"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-ok/30 bg-ok/10 p-3 text-xs text-ok animate-in fade-in"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Password updated successfully! Redirecting to Sign In...</span>
          </div>
        )}

        {codeNotice && step === 2 && (
          <div className="rounded-lg border border-accent/30 bg-accent/10 p-3 text-xs text-accent">
            <p>{codeNotice}</p>
          </div>
        )}

        {/* Step 1: Request Code */}
        {step === 1 && (
          <form onSubmit={handleRequestCode} className="space-y-4">
            <InputField
              id="email"
              label="Work Email Address"
              type="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />

            <button type="submit" className="btn w-full py-2.5 gap-2" disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating Code...
                </>
              ) : (
                <>
                  Send Recovery Code
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        )}

        {/* Step 2: Set New Password */}
        {step === 2 && (
          <form onSubmit={handleResetPassword} className="space-y-3.5">
            <InputField
              id="resetCode"
              label="Verification Reset Code"
              placeholder="Enter the code from your email"
              value={resetCode}
              onChange={(e) => setResetCode(e.target.value)}
              required
            />

            <InputField
              id="newPassword"
              label="New Password (min. 8 characters)"
              type="password"
              placeholder="••••••••••••"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />

            <InputField
              id="confirmPassword"
              label="Confirm New Password"
              type="password"
              placeholder="••••••••••••"
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
            />

            <button type="submit" className="btn w-full py-2.5 gap-2 mt-2" disabled={busy || success}>
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Updating Password...
                </>
              ) : (
                <>
                  Reset Password
                  <KeyRound className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        )}

        <div className="border-t border-line pt-4 text-center">
          <Link
            to="/login"
            className="text-xs font-medium text-muted hover:text-ink inline-flex items-center gap-1.5 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </div>
      </div>
    </div>
  );
}
