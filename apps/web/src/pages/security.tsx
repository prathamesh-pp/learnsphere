import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { message } from "../App";
import { useBeginMfaSetupMutation, useConfirmMfaSetupMutation, useCurrentUserQuery, useDisableMfaMutation, useMfaStatusQuery, useRotateSessionMutation } from "../services/api";

export function SecuritySettingsPage() {
  const userQuery = useCurrentUserQuery(); const mfaQuery = useMfaStatusQuery(); const navigate = useNavigate();
  const [beginSetup, beginState] = useBeginMfaSetupMutation(); const [confirmSetup, confirmState] = useConfirmMfaSetupMutation();
  const [disableMfa, disableState] = useDisableMfaMutation(); const [rotateSession, rotateState] = useRotateSessionMutation();
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null); const [code, setCode] = useState("");
  const [disableFormOpen, setDisableFormOpen] = useState(false); const [useRecovery, setUseRecovery] = useState(false);
  const [notice, setNotice] = useState(""); const [error, setError] = useState("");
  const user = userQuery.data?.data.user; const mfaEnabled = Boolean(mfaQuery.data?.data.enabled); const mfaRequired = Boolean(mfaQuery.data?.data.required);

  async function startMfaSetup() {
    setError(""); setNotice(""); setDisableFormOpen(false);
    try { const result = await beginSetup().unwrap(); setSetupData(result.data); setRecoveryCodes(null); }
    catch (failure) { setError(message(failure)); }
  }
  async function submitConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice("");
    try { const result = await confirmSetup({ code: code.trim() }).unwrap(); setRecoveryCodes(result.data.recoveryCodes); setSetupData(null); setCode(""); setNotice("Multi-factor authentication is enabled. Save your recovery codes; you will need a new sign-in."); }
    catch (failure) { setError(message(failure)); }
  }
  async function submitDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice(""); const form = new FormData(event.currentTarget);
    try { await disableMfa({ password: String(form.get("password")), ...(useRecovery ? { recoveryCode: String(form.get("verification")) } : { totpCode: String(form.get("verification")) }) }).unwrap(); navigate("/login?notice=mfa-disabled", { replace: true }); }
    catch (failure) { setError(message(failure)); }
  }
  async function handleRotateSession() {
    setError(""); setNotice("");
    try { await rotateSession().unwrap(); setNotice("Your active session token has been rotated."); }
    catch (failure) { setError(message(failure)); }
  }
  if (mfaQuery.isLoading) return <main className="page-wrap"><div className="center-state"><span className="spinner" />Loading security settings...</div></main>;

  return <main className="page-wrap">
    <Link className="back-link" to="/dashboard">Back to dashboard</Link>
    <div className="page-title-row"><div><div className="eyebrow">ACCOUNT SECURITY</div><h1>Security &amp; Multi-Factor Authentication</h1><p className="muted">{user ? "Signed in as " + user.email + "." : "Manage your authenticator app and session security."}</p></div><span className={mfaEnabled || recoveryCodes ? "status-pill published" : "status-pill draft"}>{mfaEnabled || recoveryCodes ? "MFA enabled" : "MFA disabled"}</span></div>
    {notice && <div className="notice success" role="status">{notice}</div>}{error && <div className="notice error" role="alert">{error}</div>}
    {mfaQuery.isError && <div className="notice error" role="alert">MFA status could not be loaded. <button className="button quiet compact" onClick={() => void mfaQuery.refetch()}>Retry</button></div>}
    <section className="editor-panel">
      <div className="panel-heading"><span className="step-index">01</span><div><h2>Authenticator app (TOTP)</h2><p>{mfaRequired ? "MFA is required while this account has a privileged organization or platform role." : "MFA is optional. Sign-in asks for a code only after you enable it here."}</p></div></div>
      {recoveryCodes ? <div className="auth-confirmation"><h3>Save your one-time recovery codes</h3><p className="muted">Use one code only if you cannot access your authenticator. Store these safely; they will not be displayed again.</p><ul className="recovery-code-list">{recoveryCodes.map((value) => <li key={value}><code>{value}</code></li>)}</ul><Link className="button primary" to="/login">Sign in with MFA</Link></div>
      : setupData ? <form className="auth-form" onSubmit={(event) => void submitConfirmation(event)}><p>Add this account to your authenticator app using the setup key or URI, then enter a 6-digit code to confirm.</p><label>Manual setup key<code className="secret-block">{setupData.secret}</code></label><label>Authenticator URI (otpauth)<code className="secret-block">{setupData.otpauthUri}</code></label><label>6-digit verification code<input name="code" inputMode="numeric" pattern="\d{6}" maxLength={6} required value={code} onChange={(event) => setCode(event.currentTarget.value)} placeholder="123456" /></label><div className="button-row"><button className="button primary" disabled={confirmState.isLoading}>{confirmState.isLoading ? "Confirming..." : "Confirm and enable MFA"}</button><button type="button" className="button quiet" onClick={() => { setSetupData(null); setCode(""); }}>Cancel</button></div></form>
      : <><div className="button-row"><button type="button" className="button primary" disabled={beginState.isLoading} onClick={() => void startMfaSetup()}>{beginState.isLoading ? "Starting setup..." : mfaEnabled ? "Replace authenticator app" : "Set up authenticator app"}</button>{mfaEnabled && !mfaRequired && <button type="button" className="button quiet" onClick={() => { setError(""); setDisableFormOpen(!disableFormOpen); }}>Disable MFA</button>}</div>
        {mfaEnabled && mfaRequired && <p className="muted">MFA cannot be disabled while this privileged role is active. Sensitive actions also require a recent MFA verification.</p>}
        {!mfaEnabled && mfaRequired && <p className="notice error" role="alert">This role requires MFA. Set it up before using protected organization or platform actions.</p>}
        {disableFormOpen && mfaEnabled && <form className="auth-form" onSubmit={(event) => void submitDisable(event)}><p>Confirm your password and one current authenticator code or unused recovery code. Disabling MFA signs out all active sessions.</p><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><label className="auth-checkbox"><input type="checkbox" checked={useRecovery} onChange={(event) => setUseRecovery(event.target.checked)} /> Use a one-time recovery code</label><label>{useRecovery ? "Recovery code" : "Authenticator code"}<input name="verification" autoComplete="one-time-code" inputMode={useRecovery ? "text" : "numeric"} maxLength={useRecovery ? 32 : 6} pattern={useRecovery ? undefined : "[0-9]{6}"} required /></label><div className="button-row"><button className="button primary" disabled={disableState.isLoading}>{disableState.isLoading ? "Disabling..." : "Confirm and disable MFA"}</button><button type="button" className="button quiet" onClick={() => setDisableFormOpen(false)}>Cancel</button></div></form>}
      </>}
    </section>
    <section className="editor-panel"><div className="panel-heading"><span className="step-index">02</span><div><h2>Active session</h2><p>Rotate your session identifier without signing out.</p></div></div><button type="button" className="button secondary" disabled={rotateState.isLoading || Boolean(recoveryCodes)} onClick={() => void handleRotateSession()}>{rotateState.isLoading ? "Rotating..." : "Rotate session"}</button></section>
  </main>;
}
