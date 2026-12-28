import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useConfirmAccountRecoveryMutation, useLazyCurrentUserQuery, useLoginMutation, useRegisterMutation, useRequestAccountRecoveryMutation } from "../services/api";

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error && "data" in error) {
    const data = (error as { data?: { error?: { message?: string } } }).data;
    if (data?.error?.message) return data.error.message;
  }
  return "We couldn't reach LearnSphere. Check your connection and try again.";
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || !error || !("data" in error)) return undefined;
  return (error as { data?: { error?: { code?: string } } }).data?.error?.code;
}

function AuthLayout({ children, title, description }: { children: React.ReactNode; title: string; description: string }) {
  return <main className="auth-screen"><aside className="auth-story"><Link className="brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link><div><span className="eyebrow">A SPACE TO MOVE FORWARD</span><h2>Make learning<br/><em>part of your momentum.</em></h2><p>Build useful skills, find your people and take your next step with confidence.</p></div><span className="auth-story-foot">Learn with purpose | Grow at your pace</span></aside><section className="auth-form-side"><div className="auth-card"><Link className="mobile-auth-brand brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link><span className="eyebrow">YOUR LEARNSPHERE ACCOUNT</span><h1>{title}</h1><p className="muted">{description}</p>{children}</div><p className="auth-legal">By continuing, you agree to use LearnSphere responsibly.</p></section></main>;
}

export function LoginPage() {
  const [login, result] = useLoginMutation(); const navigate = useNavigate(); const [params] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false); const [mfaRequired, setMfaRequired] = useState(false); const [useRecovery, setUseRecovery] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const response = await login({
      email: String(form.get("email")),
      password: String(form.get("password")),
      ...(mfaRequired ? (useRecovery ? { recoveryCode: String(form.get("mfa")) } : { totpCode: String(form.get("mfa")) }) : {}),
    });
    if ("data" in response) navigate(params.get("next") || "/dashboard", { replace: true });
    else if (errorCode(response.error) === "MFA_REQUIRED") { setMfaRequired(true); setUseRecovery(false); }
  }
  const notice = params.get("notice") === "mfa-disabled" ? "Multi-factor authentication was disabled. Sign in again with your password." : "";
  return <AuthLayout title="Welcome back" description="Sign in with your email and password."><form className="auth-form" onSubmit={submit} onChange={(event) => { const target = event.target; if (target instanceof HTMLInputElement && (target.name === "email" || target.name === "password")) { setMfaRequired(false); setUseRecovery(false); } }}>
    {notice && <p role="status" className="auth-notice">{notice}</p>}
    <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
    <label>Password<span className="password-control"><input name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required /><button type="button" className="password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Hide" : "Show"}</button></span></label>
    {mfaRequired && <section className="auth-mfa-challenge" aria-label="Multi-factor verification"><p role="status">Multi-factor authentication is enabled for this account. Enter a code to continue.</p><label className="auth-checkbox"><input type="checkbox" checked={useRecovery} onChange={(event) => setUseRecovery(event.target.checked)} /> Use a one-time recovery code</label><label>{useRecovery ? "Recovery code" : "Authenticator code"}<input name="mfa" autoComplete="one-time-code" inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 32 : 6} pattern={useRecovery ? undefined : "[0-9]{6}"} required /></label><small>Recovery codes work once. If you no longer have an authenticator or recovery code, contact support; MFA will not be bypassed.</small></section>}
    {!mfaRequired && <div className="auth-inline"><span className="muted">Authenticator codes are only requested when MFA is enabled.</span><Link to="/forgot-password">Forgot password?</Link></div>}
    {result.isError && !mfaRequired && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}
    {result.isError && mfaRequired && errorCode(result.error) !== "MFA_REQUIRED" && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}
    <button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Signing in..." : "Sign in"}</button>
  </form><p className="auth-switch">New to LearnSphere? <Link to="/register">Create an account</Link></p></AuthLayout>;
}

export function RegisterPage() {
  const [register, result] = useRegisterMutation();
  const [currentUser] = useLazyCurrentUserQuery();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const [accepted, setAccepted] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    const confirmPassword = String(form.get("confirmPassword"));
    if (password !== confirmPassword) {
      setPasswordMismatch(true);
      return;
    }
    setPasswordMismatch(false);
    const email = String(form.get("email"));
    const displayName = String(form.get("displayName"));
    const response = await register({ email, displayName, password });
    if ("data" in response) {
      try {
        await currentUser().unwrap();
        navigate("/dashboard?workspace=student", { replace: true });
        return;
      } catch {
        // Keep duplicate or otherwise unconfirmed registrations generic; never try to log in as the submitted address.
      }
      setAccepted(true);
    }
  }

  return <AuthLayout title={accepted ? "Request received" : "Create your Student account"} description={accepted ? "Registration requests are accepted for processing." : "Sign up as a student to browse courses, track progress, and earn certificates."}>{accepted ? <div className="auth-confirmation"><p>If this email address was eligible for registration, sign in with your email and password to open your Student Dashboard.</p><Link className="button button-dark full" to="/login">Go to sign in</Link></div> : <><form className="auth-form" onSubmit={submit} onChange={() => { if (passwordMismatch) setPasswordMismatch(false); }}>
    <label>Full name<input name="displayName" autoComplete="name" required minLength={1} maxLength={100} /></label>
    <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
    <label>Password<span className="password-control"><input name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "Hide" : "Show"}</button></span><small>Use at least 12 characters.</small></label>
    <label>Confirm password<input name="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} /></label>
    {passwordMismatch && <p role="alert" className="inline-error">Passwords do not match.</p>}
    {result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}
    <button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Creating account..." : "Create Student Account"}</button>
  </form><p className="auth-notice">Looking to teach, hire or manage an organization? Contact the LearnSphere administration team for authorized access.</p><p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p></>}</AuthLayout>;
}

export function ForgotPasswordPage() {
  const [request, result] = useRequestAccountRecoveryMutation(); const [submitted, setSubmitted] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); const response = await request({ email: String(form.get("email")) }); if ("data" in response) setSubmitted(true); }
  return <AuthLayout title="Account recovery" description="Enter your email to request a password reset link."><form className="auth-form" onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>{submitted && <p role="status" className="auth-notice">If an account exists for that email, recovery instructions have been sent.</p>}{result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}<button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Sending..." : "Request recovery"}</button></form><p className="auth-switch"><Link to="/login">Back to sign in</Link></p></AuthLayout>;
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [confirm, result] = useConfirmAccountRecoveryMutation();
  const [showPassword, setShowPassword] = useState(false);
  const [completed, setCompleted] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const response = await confirm({ token, password: String(form.get("password")) });
    if ("data" in response) setCompleted(true);
  }

  return (
    <AuthLayout title={completed ? "Password updated" : "Set a new password"} description={completed ? "Your password has been reset. You can now sign in." : "Choose a new password for your LearnSphere account."}>
      {completed ? (
        <div className="auth-confirmation">
          <p>Your password has been updated and previous sessions were signed out.</p>
          <Link className="button button-dark full" to="/login">Go to sign in</Link>
        </div>
      ) : !token ? (
        <div className="auth-confirmation">
          <p role="alert" className="inline-error">This password reset link is missing its token. Request a new recovery link.</p>
          <Link className="button button-dark full" to="/forgot-password">Request recovery</Link>
        </div>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          <label>
            New password
            <span className="password-control">
              <input name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} />
              <button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "Hide" : "Show"}</button>
            </span>
            <small>Use at least 12 characters.</small>
          </label>
          {result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}
          <button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Updating…" : "Reset password"}</button>
        </form>
      )}
      <p className="auth-switch"><Link to="/login">Back to sign in</Link></p>
    </AuthLayout>
  );
}
