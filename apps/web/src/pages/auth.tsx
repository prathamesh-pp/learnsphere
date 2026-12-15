import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useConfirmAccountRecoveryMutation, useLoginMutation, useRegisterMutation, useRequestAccountRecoveryMutation } from "../services/api";

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error && "data" in error) {
    const data = (error as { data?: { error?: { message?: string } } }).data;
    if (data?.error?.message) return data.error.message;
  }
  return "We couldn't reach LearnSphere. Check your connection and try again.";
}

function AuthLayout({ children, title, description }: { children: React.ReactNode; title: string; description: string }) {
  return <main className="auth-screen"><aside className="auth-story"><Link className="brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link><div><span className="eyebrow">A SPACE TO MOVE FORWARD</span><h2>Make learning<br/><em>part of your momentum.</em></h2><p>Build useful skills, find your people and take your next step with confidence.</p></div><span className="auth-story-foot">Learn with purpose · Grow at your pace</span></aside><section className="auth-form-side"><div className="auth-card"><Link className="mobile-auth-brand brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link><span className="eyebrow">YOUR LEARNSPHERE ACCOUNT</span><h1>{title}</h1><p className="muted">{description}</p>{children}</div><p className="auth-legal">By continuing, you agree to use LearnSphere responsibly.</p></section></main>;
}

export function LoginPage() {
  const [login, result] = useLoginMutation(); const navigate = useNavigate(); const [params] = useSearchParams();
  const [showPassword, setShowPassword] = useState(false); const [useRecovery, setUseRecovery] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); const response = await login({ email: String(form.get("email")), password: String(form.get("password")), ...(useRecovery ? { recoveryCode: String(form.get("mfa")) } : { totpCode: String(form.get("mfa")) }) }); if ("data" in response) navigate(params.get("next") || "/dashboard", { replace: true }); }
  return <AuthLayout title="Welcome back" description="Sign in to pick up where you left off."><form className="auth-form" onSubmit={submit}>
    <label>Email address<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
    <label>Password<span className="password-control"><input name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required /><button type="button" className="password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Hide" : "Show"}</button></span></label>
    <div className="auth-inline"><label className="auth-checkbox"><input type="checkbox" checked={useRecovery} onChange={(event) => setUseRecovery(event.target.checked)} /> Use a recovery code</label><Link to="/forgot-password">Forgot password?</Link></div>
    <label>{useRecovery ? "Recovery code" : "Authenticator code (if enabled)"}<input name="mfa" autoComplete="one-time-code" inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 64 : 6} /></label>
    {result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}<button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Signing in…" : "Sign in"}</button>
  </form><p className="auth-switch">New to LearnSphere? <Link to="/register">Create an account</Link></p></AuthLayout>;
}

export function RegisterPage() {
  const [register, result] = useRegisterMutation(); const [showPassword, setShowPassword] = useState(false); const [accepted, setAccepted] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); const response = await register({ email: String(form.get("email")), displayName: String(form.get("displayName")), password: String(form.get("password")) }); if ("data" in response) setAccepted(true); }
  return <AuthLayout title={accepted ? "Request received" : "Create your account"} description={accepted ? "Registration requests are accepted for processing. Follow any account verification instructions you receive." : "Start building skills and tracking your progress in one place."}>{accepted ? <div className="auth-confirmation"><p>We’ve accepted your request. If the account can be created, you’ll be able to sign in after completing any required verification.</p><Link className="button button-dark full" to="/login">Go to sign in</Link></div> : <><form className="auth-form" onSubmit={submit}>
    <label>Your name<input name="displayName" autoComplete="name" required minLength={1} maxLength={100} /></label><label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
    <label>Password<span className="password-control"><input name="password" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={128} /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "Hide" : "Show"}</button></span><small>Use at least 12 characters.</small></label>
    {result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}<button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Submitting…" : "Create account"}</button>
  </form><p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p></>}</AuthLayout>;
}

export function ForgotPasswordPage() {
  const [request, result] = useRequestAccountRecoveryMutation(); const [submitted, setSubmitted] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); const response = await request({ email: String(form.get("email")) }); if ("data" in response) setSubmitted(true); }
  return <AuthLayout title="Account recovery" description="Enter your email to request a password reset link."><form className="auth-form" onSubmit={submit}><label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>{submitted && <p role="status" className="auth-notice">If an account exists for that email, recovery instructions have been sent.</p>}{result.isError && <p role="alert" className="inline-error">{errorMessage(result.error)}</p>}<button className="button button-dark full" disabled={result.isLoading}>{result.isLoading ? "Sending…" : "Request recovery"}</button></form><p className="auth-switch"><Link to="/login">Back to sign in</Link></p></AuthLayout>;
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
