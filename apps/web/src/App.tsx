import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useCurrentUserQuery, useLogoutMutation } from "./services/api";

function message(error: unknown): string {
  if (typeof error === "object" && error && "data" in error) {
    const body = (error as { data?: { error?: { message?: string } } }).data;
    if (body?.error?.message) return body.error.message;
  }
  return "The LearnSphere service could not be reached.";
}

export function App() {
  const location = useLocation(); const navigate = useNavigate(); const [menuOpen, setMenuOpen] = useState(false); const session = useCurrentUserQuery(); const [logout, logoutState] = useLogoutMutation();
  const user = session.data?.data.user; const apiDown = session.isError && (session.error as { status?: number | string } | undefined)?.status !== 401;
  async function signOut() { const result = await logout(); if ("data" in result) navigate("/", { replace: true }); }
  return <div className="app-shell">
    <header className="topbar"><button className="mobile-menu-toggle" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><span/><span/></button><Link className="brand" to="/"><span className="brand-mark">LS</span> LearnSphere</Link>
      <nav className={`main-nav ${menuOpen ? "is-open" : ""}`} aria-label="Main navigation" onClick={() => setMenuOpen(false)}><NavLink to="/courses">Courses</NavLink><NavLink to="/career">Career</NavLink><NavLink to="/community">Community</NavLink><NavLink to="/about">About</NavLink>{user && <><NavLink to="/dashboard">Dashboard</NavLink><NavLink to="/learn">My learning</NavLink><NavLink to="/teach">Teach</NavLink></>}</nav>
      <div className="topbar-actions">{user ? <><Link className="topbar-tool" to="/courses" aria-label="Search courses"><SearchIcon/></Link><Link className="topbar-tool" to="/community?tab=notifications" aria-label="Notifications"><BellIcon/></Link><Link className="topbar-profile" to="/profile"><span className="avatar">{user.displayName.slice(0,1).toUpperCase()}</span><span>{user.displayName}</span></Link><button className="topbar-signout" onClick={() => void signOut()} disabled={logoutState.isLoading}>{logoutState.isLoading ? "Signing out…" : "Sign out"}</button></> : <><Link className="topbar-login" to="/login">Sign in</Link><Link className="button button-dark topbar-cta" to="/register">Get started</Link></>}</div>
    </header>
    {apiDown && <div className="api-status" role="status"><span className="api-status-dot"/>Account services are temporarily unavailable. Public course discovery remains open. <button onClick={() => void session.refetch()}>Retry</button><span className="api-status-detail">{message(session.error)}</span></div>}
    <Outlet context={{ user }} />
    <footer className="site-footer"><Link to="/" className="brand"><span className="brand-mark">LS</span> LearnSphere</Link><span>Make progress, one lesson at a time.</span><div><Link to="/courses">Courses</Link><Link to="/career">Career</Link><Link to="/community">Community</Link><Link to="/about">About</Link></div><small>© {new Date().getFullYear()}</small></footer>
    {location.pathname === "/profile" && null}
  </div>;
}

export { message };

function SearchIcon() { return <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.7" cy="8.7" r="5.7"/><path d="m13 13 4 4"/></svg>; }
function BellIcon() { return <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 8a5.5 5.5 0 0 1 11 0c0 6 2 6 2 7h-15c0-1 2-1 2-7ZM8 17h4"/></svg>; }
