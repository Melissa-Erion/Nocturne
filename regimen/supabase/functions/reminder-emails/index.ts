// Email reminders. The website can't send push notifications, so reminders whose channel includes "Email"
// (Settings › Reminders) are emailed at their local time. Runs every 15 minutes from the cron job
// 'reminder-emails' (migrations/20261216020000_email_reminders.sql).
//
// POST with the 'lifecycle_cron_auth' bearer:
//   {}                                          send every reminder that's due now (once per reminder per local day)
//   {"test": {"email": "…", "reminder_id": "…"}} send that person's reminder now, ignoring the time (for testing)
// Unsubscribe (no auth, signed link): POST ?u=<user>&r=<reminder>&t=<signature> turns email off for that reminder.
// regimenfit.ca/unsubscribe/ calls this, and the List-Unsubscribe header lets mail apps do it in one tap.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { type Candidate, contentFor, due } from "./due.ts";

const SB = Deno.env.get("SUPABASE_URL")!;
const SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const H = { apikey: SR, Authorization: `Bearer ${SR}`, "Content-Type": "application/json" };
const SITE = "https://regimenfit.ca";
const FN = `${SB}/functions/v1/reminder-emails`;
const CORS = { "Access-Control-Allow-Origin": SITE, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function secret(name: string) {
  const r = await fetch(`${SB}/rest/v1/app_secrets?select=value&name=eq.${name}`, { headers: H });
  if (!r.ok) return null;
  const rows = await r.json() as { value: string }[];
  return rows[0]?.value || null;
}

async function sign(key: string, u: string, r: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`${u}:${r}`)));
  return [...sig].slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Turn email off for one reminder: "Push + email" → "Push", "Email" → "Push". */
async function unsubscribe(u: string, r: string) {
  const q = `${SB}/rest/v1/reminders?user_id=eq.${encodeURIComponent(u)}&id=eq.${encodeURIComponent(r)}`;
  const rows = await (await fetch(`${q}&select=type,channel`, { headers: H })).json() as { type: string; channel: string }[];
  if (!rows[0]) return null;
  const channel = rows[0].channel.replace(/\s*\+\s*email/i, "").replace(/^email$/i, "Push");
  await fetch(q, { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ channel }) });
  return rows[0].type;
}

async function sendOne(c: Candidate, key: string, from: string, unsubKey: string) {
  const m = contentFor(c.type);
  const t = await sign(unsubKey, c.user_id, c.reminder_id);
  const q = `u=${encodeURIComponent(c.user_id)}&r=${encodeURIComponent(c.reminder_id)}&t=${t}`;
  const unsubPage = `${SITE}/unsubscribe/?${q}`;
  const link = SITE + m.path;
  const foot = `You're getting this because "${c.type}" is set to email in Regimen (Settings › Reminders).`;
  const text = `${m.body}\n\n${m.cta}: ${link}\n\n${foot}\nStop these emails: ${unsubPage}`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:16px;line-height:1.55;color:#15161d;max-width:520px">` +
    `<p>${esc(m.body)}</p>` +
    `<p><a href="${link}" style="display:inline-block;background:#5b4fb3;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:600">${esc(m.cta)}</a></p>` +
    `<p style="color:#75727f;font-size:13px">${esc(foot)} <a href="${unsubPage}" style="color:#75727f">Stop these emails</a></p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [c.email], subject: m.subject, html, text,
      headers: { "List-Unsubscribe": `<${FN}?${q}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }),
  });
  return r.ok;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = new URL(req.url);
  const unsubKey = await secret("reminder_unsub_key");
  if (!unsubKey) return json({ error: "not configured" }, 500);

  // One-tap unsubscribe (from the email's link page or the mail app's unsubscribe button).
  const u = url.searchParams.get("u"), r = url.searchParams.get("r"), t = url.searchParams.get("t");
  if (u || r || t) {
    if (!u || !r || !t || t !== await sign(unsubKey, u, r)) return json({ error: "That link isn't valid." }, 400);
    const type = await unsubscribe(u, r);
    return type ? json({ ok: true, type }) : json({ error: "Reminder not found." }, 404);
  }

  const auth = await secret("lifecycle_cron_auth");
  if (!auth || req.headers.get("Authorization") !== `Bearer ${auth}`) return json({ error: "unauthorized" }, 401);
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return json({ skipped: "RESEND_API_KEY is not set" });
  const from = (await secret("email_from")) || "Regimen <hello@regimenfit.ca>";
  const b = await req.json().catch(() => ({})) as { test?: { email?: string; reminder_id?: string } };

  const cr = await fetch(`${SB}/rest/v1/rpc/reminder_email_candidates`, { method: "POST", headers: H, body: "{}" });
  if (!cr.ok) return json({ error: "could not load reminders", status: cr.status }, 500);
  const all = await cr.json() as Candidate[];

  if (b.test) {
    const c = all.find(x => x.email.toLowerCase() === String(b.test!.email || "").toLowerCase() && x.reminder_id === b.test!.reminder_id);
    if (!c) return json({ error: "no email reminder with that email and id" }, 404);
    return json({ sent: await sendOne(c, key, from, unsubKey), type: c.type });
  }

  const now = new Date(); let sent = 0, failed = 0;
  for (const c of all) {
    const d = due(c, now); if (!d.due) continue;
    // Claim today's send first; a duplicate row means it already went out.
    const claim = await fetch(`${SB}/rest/v1/reminder_sends`, {
      method: "POST", headers: { ...H, Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({ user_id: c.user_id, reminder_id: c.reminder_id, local_date: d.localDate }),
    });
    const rows = claim.ok ? await claim.json() as unknown[] : [];
    if (!rows.length) continue;
    if (await sendOne(c, key, from, unsubKey)) sent++;
    else {
      failed++;
      // Let the next run try again.
      await fetch(`${SB}/rest/v1/reminder_sends?user_id=eq.${c.user_id}&reminder_id=eq.${encodeURIComponent(c.reminder_id)}&local_date=eq.${d.localDate}`, { method: "DELETE", headers: H });
    }
    if (sent >= 300) break;
  }
  return json({ checked: all.length, sent, failed });
});
