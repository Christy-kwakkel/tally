// Tally reminders. Runs as a Supabase Edge Function (deployed as "smooth-endpoiremindnt", Verify JWT off).
// GET  -> the public key a browser needs to subscribe to notifications.
// POST -> called every 5 minutes by the database; sends whatever reminders are due.
// POST {"test":true} with a signed-in user's token -> sends that user a test notification.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const APP = "https://christy-kwakkel.github.io/tally/";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s: string) => new Date(s + "T00:00:00Z");
const addDays = (s: string, n: number) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dow = (s: string) => (parse(s).getUTCDay() + 6) % 7; // Monday = 0
const monday = (s: string) => addDays(s, -dow(s));

function localNow(tz: string) {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date())) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

// deno-lint-ignore no-explicit-any
async function build(db: any, userId: string, today: string, slot: string) {
  const since = addDays(today, -90);
  const q = (kind: string) => db.from("items").select("id,data").eq("user_id", userId).eq("kind", kind).eq("deleted", false);
  const [habits, todos, checks] = await Promise.all([
    q("habit"), q("todo").eq("data->>done", "false").limit(500), q("check").gte("data->>date", since).limit(5000),
  ]);
  const done = new Set((checks.data || []).map((c: { id: string }) => c.id));
  // deno-lint-ignore no-explicit-any
  const isDone = (h: any, d: string) => done.has(`check:${h.id}:${d}`);
  // deno-lint-ignore no-explicit-any
  const weekCount = (h: any, d: string) => { const m = monday(d); let n = 0; for (let i = 0; i < 7; i++) if (isDone(h, addDays(m, i))) n++; return n; };
  const open: string[] = [], risk: string[] = [];
  for (const h of habits.data || []) {
    const d = h.data;
    if (isDone(h, today)) continue;
    if (d.mode === "week") {
      const need = d.times - weekCount(h, today);
      if (need <= 0) continue;
      open.push(`${d.name} (${d.times - need}/${d.times} this week)`);
      if (need >= 7 - dow(today)) risk.push(`${d.name}: needed today to reach ${d.times}x this week`);
    } else {
      if (!d.days.includes(dow(today)) || today < d.created) continue;
      open.push(d.name);
      let n = 0;
      for (let x = addDays(today, -1), i = 0; i < 90 && x >= d.created; i++, x = addDays(x, -1)) {
        if (!d.days.includes(dow(x))) continue;
        if (isDone(h, x)) n++; else break;
      }
      if (n >= 2) risk.push(`${d.name}: ${n} day streak`);
    }
  }
  // deno-lint-ignore no-explicit-any
  const due = (todos.data || []).filter((t: any) => t.data.due && t.data.due <= today).map((t: any) => t.data.title);
  if (!open.length && !due.length) return null;
  const lines: string[] = [];
  if (open.length) lines.push(`Habits: ${open.join(", ")}`);
  if (slot === "evening" && risk.length) lines.push(`Streak at risk: ${risk.join("; ")}`);
  if (due.length) lines.push(`Tasks due: ${due.join(", ")}`);
  return { title: slot === "morning" ? "Today in Tally" : "Still open today", body: lines.join("\n"), tag: slot };
}

// deno-lint-ignore no-explicit-any
async function send(db: any, userId: string, payload: unknown) {
  const { data: subs } = await db.from("items").select("id,data").eq("user_id", userId).eq("kind", "push").eq("deleted", false);
  let sent = 0;
  for (const s of subs || []) {
    try { await webpush.sendNotification(s.data.sub, JSON.stringify(payload)); sent++; }
    // deno-lint-ignore no-explicit-any
    catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) // the device unsubscribed: forget it
        await db.from("items").update({ deleted: true, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("id", s.id);
      else console.error("push failed", e?.statusCode, e?.body || e?.message);
    }
  }
  return sent;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // The signing keys are made once and kept in a table only this function can read.
    let { data: keys } = await db.from("push_keys").select("*").eq("id", 1).maybeSingle();
    if (!keys) {
      const k = webpush.generateVAPIDKeys();
      await db.from("push_keys").insert({ id: 1, public_key: k.publicKey, private_key: k.privateKey });
      ({ data: keys } = await db.from("push_keys").select("*").eq("id", 1).maybeSingle());
    }
    if (!keys) return json({ error: "could not load keys" }, 500);
    if (req.method === "GET") return json({ publicKey: keys.public_key });
    webpush.setVapidDetails(APP, keys.public_key, keys.private_key);

    const body = await req.json().catch(() => ({}));
    if (body.test) {
      const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
      const { data: u } = await db.auth.getUser(token);
      if (!u?.user) return json({ error: "not signed in" }, 401);
      const sent = await send(db, u.user.id, { title: "Tally", body: "Reminders are working on this device.", tag: "test" });
      return json({ sent });
    }

    const { data: all } = await db.from("items").select("user_id,data").eq("id", "settings").eq("deleted", false);
    let sent = 0;
    for (const s of all || []) {
      if (!s.data?.enabled) continue;
      let now; try { now = localNow(s.data.tz || "Europe/Amsterdam"); } catch { now = localNow("Europe/Amsterdam"); }
      for (const slot of ["morning", "evening"]) {
        const [h, m] = String(s.data[slot] || "").split(":").map(Number);
        if (Number.isNaN(h) || Number.isNaN(m)) continue;
        const late = now.minutes - (h * 60 + m);
        if (late < 0 || late >= 20) continue;
        // One row per user, day and slot: a second run in the same window finds it and skips.
        const { error } = await db.from("push_log").insert({ user_id: s.user_id, slot: `${now.date}:${slot}` });
        if (error) continue;
        const payload = await build(db, s.user_id, now.date, slot);
        if (payload) sent += await send(db, s.user_id, payload);
      }
    }
    return json({ sent });
  } catch (e) {
    console.error(e);
    return json({ error: String(e) }, 500);
  }
});
