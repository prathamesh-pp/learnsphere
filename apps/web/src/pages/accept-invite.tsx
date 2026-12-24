import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAcceptInvitationWithPasswordMutation, usePreviewInvitationQuery } from "../services/api";

function errorText(error: unknown): string {
  if (typeof error === "object" && error && "data" in error) {
    const data = (error as { data?: { error?: { message?: string } } }).data;
    if (data?.error?.message) return data.error.message;
  }
  return "This invitation could not be processed.";
}

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const preview = usePreviewInvitationQuery(token, { skip: token.length < 20 });
  const [accept, result] = useAcceptInvitationWithPasswordMutation();
  const [showPassword, setShowPassword] = useState(false);
  const [mismatch, setMismatch] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    const confirmPassword = String(form.get("confirmPassword"));
    if (password !== confirmPassword) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    const displayName = form.get("displayName") ? String(form.get("displayName")).trim() : undefined;
    await accept({ token, ...(displayName ? { displayName } : {}), password });
  }

  return (
    <main className="auth-screen">
      <aside className="auth-story">
        <Link className="brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link>
        <div>
          <span className="eyebrow">AUTHORIZED INVITATION</span>
          <h2>Activate your<br /><em>organization workspace.</em></h2>
          <p>Set your own password to accept your administrator-assigned role.</p>
        </div>
        <span className="auth-story-foot">Single-use invitation · Role-scoped access</span>
      </aside>
      <section className="auth-form-side">
        <div className="auth-card">
          <Link className="mobile-auth-brand brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link>
          <span className="eyebrow">INVITATION</span>
          {token.length < 20 ? (
            <>
              <h1>Invitation link invalid</h1>
              <p role="alert" className="inline-error">This invitation link is missing its token.</p>
              <Link className="button button-dark full" to="/login">Go to sign in</Link>
            </>
          ) : preview.isLoading ? (
            <p>Checking invitation…</p>
          ) : preview.isError ? (
            <>
              <h1>Invitation unavailable</h1>
              <p role="alert" className="inline-error">{errorText(preview.error)}</p>
              <Link className="button button-dark full" to="/login">Go to sign in</Link>
            </>
          ) : result.isSuccess ? (
            <>
              <h1>Account activated</h1>
              <p role="status" className="auth-notice">
                Your access to <strong>{result.data.data.organizationName}</strong> ({result.data.data.roles.join(", ")}) is now active.
              </p>
              <Link className="button button-dark full" to="/login">Sign in to continue</Link>
            </>
          ) : preview.data ? (
            <>
              <h1>Join {preview.data.data.organizationName}</h1>
              <p className="muted">
                Invited email: <strong>{preview.data.data.email}</strong> · Assigned role(s): <strong>{preview.data.data.roles.join(", ")}</strong>
              </p>
              {preview.data.data.accountSuspended ? (
                <p role="alert" className="inline-error">This account is currently suspended. Contact your administrator.</p>
              ) : (
                <form className="auth-form" onSubmit={submit} onChange={() => { if (mismatch) setMismatch(false); }}>
                  {!preview.data.data.existingAccount && (
                    <label>Full name<input name="displayName" required minLength={1} maxLength={100} autoComplete="name" /></label>
                  )}
                  <label>
                    Set password
                    <span className="password-control">
                      <input name="password" type={showPassword ? "text" : "password"} required minLength={12} maxLength={128} autoComplete="new-password" />
                      <button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Hide" : "Show"}</button>
                    </span>
                    <small>Use at least 12 characters.</small>
                  </label>
                  <label>Confirm password<input name="confirmPassword" type={showPassword ? "text" : "password"} required minLength={12} maxLength={128} autoComplete="new-password" /></label>
                  {mismatch && <p role="alert" className="inline-error">Passwords do not match.</p>}
                  {result.isError && <p role="alert" className="inline-error">{errorText(result.error)}</p>}
                  <button className="button button-dark full" disabled={result.isLoading}>
                    {result.isLoading ? "Activating…" : "Activate account & accept invitation"}
                  </button>
                </form>
              )}
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}
