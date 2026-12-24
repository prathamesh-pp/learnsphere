import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  useCurrentUserQuery,
  useSaveSocialNotificationPreferencesMutation,
  useSaveSocialProfileMutation,
  useSocialNotificationPreferencesQuery,
  useSocialProfileQuery,
  useUpdateCurrentUserMutation,
} from "../services/api";
import { ProfileEntryPage } from "./public";

export function StudentProfilePage() {
  const session = useCurrentUserQuery();
  const user = session.data?.data.user;
  const socialProfile = useSocialProfileQuery(undefined, { skip: !user });
  const prefs = useSocialNotificationPreferencesQuery(undefined, { skip: !user });

  const [updateUser, userState] = useUpdateCurrentUserMutation();
  const [saveProfile, profileState] = useSaveSocialProfileMutation();
  const [savePrefs, prefsState] = useSaveSocialNotificationPreferencesMutation();

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  if (!user) return <ProfileEntryPage />;

  const profile = socialProfile.data?.data.profile;
  const notifPrefs = prefs.data?.data;

  async function submitAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const displayName = String(new FormData(e.currentTarget).get("displayName") ?? "").trim();
    try {
      await updateUser({ displayName }).unwrap();
      setNotice("Account name updated.");
    } catch {
      setError("Could not update display name.");
    }
  }

  async function submitSocial(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice("");
    setError("");
    const form = new FormData(e.currentTarget);
    const skills = String(form.get("skills") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await saveProfile({
        headline: String(form.get("headline") ?? ""),
        bio: String(form.get("bio") ?? ""),
        location: String(form.get("location") ?? ""),
        visibility: String(form.get("visibility") ?? "public") as "public" | "connections" | "private",
        skills,
      }).unwrap();
      setNotice("Profile details saved.");
    } catch {
      setError("Could not save profile details.");
    }
  }

  async function togglePref(key: "comments" | "messages" | "communities" | "follows" | "connections", value: boolean) {
    setNotice("");
    setError("");
    try {
      await savePrefs({ [key]: value }).unwrap();
      setNotice("Notification preferences updated.");
    } catch {
      setError("Could not update notification preferences.");
    }
  }

  return (
    <main className="onboarding-page">
      <header>
        <span className="eyebrow">STUDENT ACCOUNT & PROFILE</span>
        <h1>{user.displayName}</h1>
        <p>{user.email}</p>
      </header>

      {notice && <p role="status" className="auth-notice">{notice}</p>}
      {error && <p role="alert" className="inline-error">{error}</p>}

      <section className="onboarding-panel">
        <h2>Account details</h2>
        <form className="auth-form" onSubmit={(e) => void submitAccount(e)}>
          <label>
            Full name
            <input name="displayName" required minLength={1} maxLength={100} defaultValue={user.displayName} />
          </label>
          <button className="button button-dark" disabled={userState.isLoading}>
            {userState.isLoading ? "Saving…" : "Update name"}
          </button>
        </form>
        <div className="community-actions">
          <Link className="button button-outline" to="/settings/security">Password, MFA & Sessions</Link>
          <Link className="button button-outline" to="/profile/career">Career Profile</Link>
        </div>
      </section>

      <section className="onboarding-panel">
        <h2>Learning & Community Profile</h2>
        {socialProfile.isLoading ? <p>Loading profile…</p> : (
          <form className="auth-form" key={JSON.stringify(profile ?? {})} onSubmit={(e) => void submitSocial(e)}>
            <label>Headline<input name="headline" maxLength={160} defaultValue={profile?.headline ?? ""} placeholder="Computer Science student · Full-stack learner" /></label>
            <label>Bio<textarea name="bio" rows={3} maxLength={4000} defaultValue={profile?.bio ?? ""} /></label>
            <label>Location<input name="location" maxLength={120} defaultValue={profile?.location ?? ""} /></label>
            <label>Skills (comma-separated)<input name="skills" defaultValue={profile?.skills?.join(", ") ?? ""} /></label>
            <label>Profile visibility
              <select name="visibility" defaultValue={profile?.visibility ?? "public"}>
                <option value="public">Public</option>
                <option value="connections">Connections only</option>
                <option value="private">Private</option>
              </select>
            </label>
            <button className="button button-dark" disabled={profileState.isLoading}>
              {profileState.isLoading ? "Saving…" : "Save profile"}
            </button>
          </form>
        )}
      </section>

      <section className="onboarding-panel">
        <h2>Notification Preferences</h2>
        {prefs.isLoading ? <p>Loading preferences…</p> : notifPrefs && (
          <div className="onboarding-status-list">
            {(
              [
                ["comments", "Course & post comment replies"],
                ["messages", "Direct and group messages"],
                ["communities", "Community updates"],
                ["connections", "Connection requests and approvals"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="jobs-checkbox">
                <input
                  type="checkbox"
                  disabled={prefsState.isLoading}
                  checked={Boolean(notifPrefs[key])}
                  onChange={(e) => void togglePref(key, e.target.checked)}
                />
                {label}
              </label>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
