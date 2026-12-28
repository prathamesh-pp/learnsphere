import { useState, type FormEvent } from "react";
import { useCurrentUserQuery, useCreateSupportTicketMutation, useMyOrganizationsQuery, useReplySupportTicketMutation, useSupportTicketQuery, useSupportTicketsQuery, useUpdateSupportTicketMutation } from "../services/api";

function errorText(error: unknown) { return typeof error === "object" && error && "data" in error ? ((error as { data?: { error?: { message?: string } } }).data?.error?.message ?? "Request failed.") : "Request failed."; }
export function SupportPage() {
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState(""); const [statusFilter, setStatusFilter] = useState(""); const [page, setPage] = useState(1);
  const tickets = useSupportTicketsQuery({ page, limit: 25, ...(search.trim() ? { search: search.trim() } : {}), ...(statusFilter ? { status: statusFilter } : {}) });
  const detail = useSupportTicketQuery(selected, { skip: !selected });
  const orgs = useMyOrganizationsQuery();
  const user = useCurrentUserQuery().data?.data.user;
  const isPlatformAdmin = Boolean(user?.platformPermissions?.includes("users.manage"));
  const [createTicket, createState] = useCreateSupportTicketMutation();
  const [reply, replyState] = useReplySupportTicketMutation();
  const [update, updateState] = useUpdateSupportTicketMutation();

  async function submitTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    try {
      const result = await createTicket({ subject: String(form.get("subject")), description: String(form.get("description")), category: String(form.get("category")), priority: String(form.get("priority")), ...(String(form.get("tenantId")) ? { tenantId: String(form.get("tenantId")) } : {}) }).unwrap();
      setSelected(result.data.id); setNotice(`Ticket ${result.data.reference} created.`); event.currentTarget.reset();
    } catch (error) { setNotice(errorText(error)); }
  }
  async function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!selected) return; const form = new FormData(event.currentTarget);
    try { await reply({ ticketId: selected, body: String(form.get("body")) }).unwrap(); event.currentTarget.reset(); setNotice("Reply sent."); }
    catch (error) { setNotice(errorText(error)); }
  }

  return <main className="onboarding-page">
    <header><span className="eyebrow">LEARNSPHERE HELP</span><h1>{isPlatformAdmin ? "Support queue" : "Help & support"}</h1><p>Send a private request and follow replies in your ticket history.</p></header>
    {notice && <p role="status" className="auth-notice">{notice}</p>}
    <div className="onboarding-panel"><h2>Open a support ticket</h2><form className="auth-form" onSubmit={(event) => void submitTicket(event)}>
      <label>Subject<input name="subject" required minLength={3} maxLength={160}/></label>
      <label>Category<select name="category"><option value="ACCOUNT">Account</option><option value="BILLING">Billing</option><option value="COURSE">Course</option><option value="ASSESSMENT">Assessment</option><option value="PLACEMENT">Placement</option><option value="TECHNICAL">Technical</option><option value="OTHER">Other</option></select></label>
      <label>Priority<select name="priority"><option value="NORMAL">Normal</option><option value="LOW">Low</option><option value="HIGH">High</option><option value="URGENT">Urgent</option></select></label>
      <label>Related organization (optional)<select name="tenantId"><option value="">Personal request</option>{(orgs.data?.data.organizations ?? []).map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select></label>
      <label>Describe the issue<textarea name="description" required minLength={10} maxLength={8000}/></label>
      <button className="button button-dark" disabled={createState.isLoading}>{createState.isLoading ? "Creating…" : "Create ticket"}</button>
    </form></div>
    <section className="onboarding-panel"><h2>Ticket history</h2>
      <div className="community-actions"><label>Search tickets<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Subject or reference"/></label><label>Status<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="">All statuses</option>{["OPEN", "IN_PROGRESS", "WAITING_FOR_RESPONSE", "RESOLVED", "CLOSED"].map((status) => <option key={status}>{status}</option>)}</select></label></div>
      {tickets.isLoading ? <p role="status">Loading tickets…</p> : tickets.isError ? <p role="alert">{errorText(tickets.error)}</p> : (tickets.data?.data.items.length ?? 0) === 0 ? <p>You have no support tickets matching these filters.</p> : <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Subject</th><th>Organization</th><th>Status</th><th>Updated</th></tr></thead><tbody>{tickets.data?.data.items.map((ticket) => <tr key={ticket.id}><td><button className="text-button" onClick={() => setSelected(ticket.id)}>{ticket.reference}</button></td><td>{ticket.subject}</td><td>{ticket.organization?.name ?? "Personal"}</td><td>{ticket.status.replaceAll("_", " ")}</td><td>{new Date(ticket.updatedAt).toLocaleDateString()}</td></tr>)}</tbody></table></div>}
      <div className="community-actions"><button className="button button-outline" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous page</button><span>Page {page} of {tickets.data?.data.pages ?? 1}</span><button className="button button-outline" disabled={page >= (tickets.data?.data.pages ?? 1)} onClick={() => setPage((value) => value + 1)}>Next page</button></div>
    </section>
    {selected && <section className="onboarding-panel"><button className="button button-outline" onClick={() => setSelected("")}>Close ticket view</button>
      {detail.isLoading ? <p role="status">Loading conversation…</p> : detail.isError ? <p role="alert">{errorText(detail.error)}</p> : detail.data && <>
        <h2>{detail.data.data.reference}: {detail.data.data.subject}</h2><p>{detail.data.data.status.replaceAll("_", " ")} · {detail.data.data.priority} · {detail.data.data.organization?.name ?? "Personal"}</p>
        <ol className="support-conversation">{detail.data.data.replies.map((item) => <li key={item.id}><strong>{item.author.displayName}</strong><time>{new Date(item.createdAt).toLocaleString()}</time><p>{item.body}</p></li>)}</ol>
        {detail.data.data.status !== "CLOSED" && <form className="auth-form" onSubmit={(event) => void submitReply(event)}><label>Reply<textarea name="body" required minLength={1} maxLength={8000}/></label><button className="button button-dark" disabled={replyState.isLoading}>Send reply</button></form>}
        {isPlatformAdmin && <div className="support-admin-actions"><label>Set ticket status<select value={detail.data.data.status} onChange={(event) => void update({ ticketId: selected, status: event.target.value }).unwrap().then(() => setNotice("Ticket status updated.")).catch((error) => setNotice(errorText(error)))} disabled={updateState.isLoading}>{["OPEN", "IN_PROGRESS", "WAITING_FOR_RESPONSE", "RESOLVED", "CLOSED"].map((status) => <option key={status}>{status}</option>)}</select></label>{detail.data.data.assignee?.id === user?.id ? <p>Assigned to you.</p> : <button type="button" className="button button-outline" disabled={updateState.isLoading} onClick={() => void update({ ticketId: selected, assignedToId: user?.id ?? null }).unwrap().then(() => setNotice("Ticket assigned to you.")).catch((error) => setNotice(errorText(error)))}>Assign to me</button>}<p>Changes require recent platform administrator MFA.</p></div>}
      </>}
    </section>}
  </main>;
}
