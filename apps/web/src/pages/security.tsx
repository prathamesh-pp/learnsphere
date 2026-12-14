import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { message } from "../App";
import {
  useBeginMfaSetupMutation,
  useConfirmMfaSetupMutation,
  useCurrentUserQuery,
  useMfaStatusQuery,
  useRotateSessionMutation,
} from "../services/api";

export function SecuritySettingsPage() {
  const userQuery = useCurrentUserQuery();
  const mfaQuery = useMfaStatusQuery();
  const [beginSetup, beginState] = useBeginMfaSetupMutation();
  const [confirmSetup, confirmState] = useConfirmMfaSetupMutation();
  const [rotateSession, rotateState] = useRotateSessionMutation();

  const [setupData, setSetupData] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const user = userQuery.data?.data.user;
  const mfaEnabled = Boolean(mfaQuery.data?.data.enabled);

  async function startMfaSetup() {
    setError("");
    setNotice("");
    try {
      const result = await beginSetup().unwrap();
      setSetupData(result.data);
      setRecoveryCodes(null);
    } catch (failure) {
      setError(message(failure));
    }
  }

  async function submitConfirmation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const result = await confirmSetup({ code: code.trim() }).unwrap();
      setRecoveryCodes(result.data.recoveryCodes);
      setSetupData(null);
      setCode("");
      setNotice("Multi-factor authentication is now enabled. Save your recovery codes and sign in again.");
    } catch (failure) {
      setError(message(failure));
    }
  }

  async function handleRotateSession() {
    setError("");
    setNotice("");
    try {
      await rotateSession().unwrap();
      setNotice("Your active session token has been rotated.");
    } catch (failure) {
      setError(message(failure));
    }
  }

  if (mfaQuery.isLoading) {
    return (
      <main className="page-wrap">
        <div className="center-state">
          <span className="spinner" />
          Loading security settings…
        </div>
      </main>
    );
  }

  return (
    <main className="page-wrap">
      <Link className="back-link" to="/dashboard">← Dashboard</Link>
      <div className="page-title-row">
        <div>
          <div className="eyebrow">ACCOUNT SECURITY</div>
          <h1>Security &amp; Multi-Factor Authentication</h1>
          <p className="muted">
            {user ? `Signed in as ${user.email}.` : "Manage your authenticator app and session security."}
          </p>
        </div>
        <span className={`status-pill ${mfaEnabled || recoveryCodes ? "published" : "draft"}`}>
          {mfaEnabled || recoveryCodes ? "MFA enabled" : "MFA disabled"}
        </span>
      </div>

      {notice && <div className="notice success" role="status">{notice}</div>}
      {error && <div className="notice error" role="alert">{error}</div>}
      {mfaQuery.isError && (
        <div className="notice error" role="alert">
          MFA status could not be loaded.{" "}
          <button className="button quiet compact" onClick={() => void mfaQuery.refetch()}>Retry</button>
        </div>
      )}

      <section className="editor-panel">
        <div className="panel-heading">
          <span className="step-index">01</span>
          <div>
            <h2>Authenticator app (TOTP)</h2>
            <p>Protect your account with a 6-digit verification code from an authenticator app.</p>
          </div>
        </div>

        {recoveryCodes ? (
          <div className="auth-confirmation">
            <h3>Save your one-time recovery codes</h3>
            <p className="muted">
              Each code can be used once if you lose access to your authenticator app. Store them in a safe place—they will not be shown again.
            </p>
            <ul className="recovery-code-list">
              {recoveryCodes.map((value) => (
                <li key={value}><code>{value}</code></li>
              ))}
            </ul>
            <Link className="button primary" to="/login">Sign in with MFA</Link>
          </div>
        ) : setupData ? (
          <form className="auth-form" onSubmit={(event) => void submitConfirmation(event)}>
            <p>Add this account to your authenticator app using the setup key or URI below, then enter a 6-digit code to confirm.</p>
            <label>
              Manual setup key
              <code className="secret-block">{setupData.secret}</code>
            </label>
            <label>
              Authenticator URI (otpauth)
              <code className="secret-block">{setupData.otpauthUri}</code>
            </label>
            <label>
              6-digit verification code
              <input
                name="code"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={code}
                onChange={(event) => setCode(event.currentTarget.value)}
                placeholder="123456"
              />
            </label>
            <div className="button-row">
              <button className="button primary" disabled={confirmState.isLoading}>
                {confirmState.isLoading ? "Confirming…" : "Confirm and enable MFA"}
              </button>
              <button
                type="button"
                className="button quiet"
                onClick={() => {
                  setSetupData(null);
                  setCode("");
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="button-row">
            <button
              type="button"
              className="button primary"
              disabled={beginState.isLoading}
              onClick={() => void startMfaSetup()}
            >
              {beginState.isLoading ? "Starting setup…" : mfaEnabled ? "Reconfigure authenticator app" : "Set up authenticator app"}
            </button>
          </div>
        )}
      </section>

      <section className="editor-panel">
        <div className="panel-heading">
          <span className="step-index">02</span>
          <div>
            <h2>Active session</h2>
            <p>Rotate your session identifier without signing out.</p>
          </div>
        </div>
        <button
          type="button"
          className="button secondary"
          disabled={rotateState.isLoading || Boolean(recoveryCodes)}
          onClick={() => void handleRotateSession()}
        >
          {rotateState.isLoading ? "Rotating…" : "Rotate session"}
        </button>
      </section>
    </main>
  );
}
