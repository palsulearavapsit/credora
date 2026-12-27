import { isSupabaseConfigured, supabase } from "./supabase";

const defaultRules = {
  defaultThreshold: 3,
  contactStart: "08:00",
  contactEnd: "20:00",
  maxNudges: 2,
};
const pendingCaseWrites = new Map();

const latestAt = (entries = []) => entries
  .map((entry) => entry.at || entry.createdAt)
  .filter(Boolean)
  .sort((left, right) => new Date(right).getTime() - new Date(left).getTime())[0] || null;

const maskedPhone = (phone = "") => `••••••${String(phone).slice(-4)}`;

const toCaseRow = (item) => ({
  id: item.id,
  account_id: item.accountId,
  borrower_name: item.name,
  masked_phone: maskedPhone(item.phone),
  product: item.product || "Personal Loan",
  amount_due: Number(item.amount) || 0,
  dpd: Number(item.dpd) || 0,
  missed_emis: Number(item.emi) || 0,
  language: item.language || "English",
  pin_code: item.pincode || "",
  city: item.city || "",
  state: item.state || "",
  risk_score: Number(item.riskScore) || 0,
  risk_factors: item.riskFactors || [],
  sentiment: item.sentiment || "Neutral",
  reason: item.reason || item.notes?.[item.notes.length - 1]?.reason || null,
  channel: item.channel || "Digital Self-Cure",
  assigned_agent: item.agent || "Digital",
  defaulted: Boolean(item.defaulted),
  status: item.status || "Open",
  broken_ptps: Number(item.brokenPtps) || 0,
  nudge_count: (item.nudges || []).length,
  payment_status: item.payments?.some((payment) => payment.status === "Confirmed")
    ? "Confirmed"
    : item.payments?.length ? "Pending Gateway Confirmation" : "Not paid",
  last_contact_at: latestAt([...(item.nudges || []), ...(item.calls || [])]),
  contact_outcomes: item.contactOutcomes || [],
  note_sentiment: item.noteSentiment || null,
  next_action: item.nextAction || null,
  ptps: item.ptps || [],
  disputes: item.disputes || [],
  nudges: item.nudges || [],
  calls: item.calls || [],
  updated_at: new Date().toISOString(),
});

const fromCaseRow = (row) => ({
  id: row.id,
  accountId: row.account_id,
  name: row.borrower_name,
  phone: row.masked_phone || "",
  initials: String(row.borrower_name || "").split(/\s+/).map((part) => part[0] || "").join("").slice(0, 2).toUpperCase(),
  product: row.product,
  amount: Number(row.amount_due) || 0,
  dpd: Number(row.dpd) || 0,
  emi: Number(row.missed_emis) || 0,
  pincode: row.pin_code,
  city: row.city,
  state: row.state,
  language: row.language || "English",
  riskScore: Number(row.risk_score) || 0,
  riskFactors: row.risk_factors || [],
  sentiment: row.sentiment || "Neutral",
  reason: row.reason,
  channel: row.channel,
  agent: row.assigned_agent,
  defaulted: Boolean(row.defaulted),
  status: row.status || "Open",
  brokenPtps: Number(row.broken_ptps) || 0,
  contactOutcomes: row.contact_outcomes || [],
  noteSentiment: row.note_sentiment,
  nextAction: row.next_action,
  ptps: row.ptps || [],
  disputes: row.disputes || [],
  nudges: row.nudges || [],
  calls: row.calls || [],
  notes: [],
  visits: [],
  payments: [],
});

const mapNote = (row) => ({
  id: row.id,
  at: row.created_at,
  text: row.transcript,
  language: row.language,
  reason: row.reason,
  sentiment: row.sentiment,
  promisedDate: row.promised_date,
});

const mapVisit = (row) => ({
  id: row.id,
  at: row.created_at,
  coordinates: `${Number(row.lat).toFixed(5)}, ${Number(row.lng).toFixed(5)}`,
  location: row.is_mock_gps ? "Demo GPS fallback" : "GPS check-in",
  gpsFallback: row.is_mock_gps,
  idempotencyKey: row.idempotency_key,
});

const mapPayment = (row) => ({
  id: row.id,
  amount: Number(row.amount) || 0,
  method: row.method,
  gatewayRef: row.gateway_ref,
  status: row.status,
  createdAt: row.created_at,
  idempotencyKey: row.idempotency_key,
});

const mapAudit = (row) => ({
  id: row.id,
  timestamp: row.created_at,
  agent: row.agent,
  caseId: row.case_id,
  tool: row.tool,
  level: row.status || "info",
  reasoning: row.reasoning || "",
  guardrail: row.guardrail || "",
  action: row.delta?.action || "",
});

const toAuditRow = (entry) => ({
  id: entry.id,
  agent: entry.agent,
  case_id: entry.caseId || null,
  tool: entry.tool,
  status: entry.level || "info",
  reasoning: entry.reasoning || "",
  guardrail: entry.guardrail || "",
  delta: { action: entry.action || "" },
  created_at: entry.timestamp || new Date().toISOString(),
});

const dbError = (error) => {
  const wrapped = new Error(error?.message || "Supabase request failed.");
  wrapped.code = error?.code;
  wrapped.details = error?.details;
  return wrapped;
};

const ensureClient = () => {
  if (!supabase) throw new Error("Supabase is not configured.");
  return supabase;
};

export { defaultRules, isSupabaseConfigured };

export async function loadCases() {
  const client = ensureClient();
  const [caseResult, noteResult, visitResult, paymentResult] = await Promise.all([
    client.from("cases").select("*").order("updated_at", { ascending: false }),
    client.from("borrower_notes").select("*").order("created_at", { ascending: true }),
    client.from("visit_logs").select("*").order("created_at", { ascending: true }),
    client.from("payment_events").select("*").order("created_at", { ascending: true }),
  ]);
  for (const result of [caseResult, noteResult, visitResult, paymentResult]) {
    if (result.error) throw dbError(result.error);
  }
  const byCase = (rows) => rows.reduce((grouped, row) => {
    (grouped[row.case_id] ||= []).push(row);
    return grouped;
  }, {});
  const notes = byCase(noteResult.data || []);
  const visits = byCase(visitResult.data || []);
  const payments = byCase(paymentResult.data || []);
  return (caseResult.data || []).map((row) => ({
    ...fromCaseRow(row),
    notes: (notes[row.id] || []).map(mapNote),
    visits: (visits[row.id] || []).map(mapVisit),
    payments: (payments[row.id] || []).map(mapPayment),
  }));
}

export async function loadAuditLogs() {
  const { data, error } = await ensureClient()
    .from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) throw dbError(error);
  return (data || []).map(mapAudit);
}

export async function loadRules() {
  const { data, error } = await ensureClient()
    .from("system_rules").select("*").eq("id", "default").maybeSingle();
  if (error) throw dbError(error);
  return data ? {
    defaultThreshold: data.default_emi_threshold,
    contactStart: String(data.quiet_hours_end).slice(0, 5),
    contactEnd: String(data.quiet_hours_start).slice(0, 5),
    maxNudges: data.max_nudges_24h,
  } : defaultRules;
}

export async function saveRules(rules) {
  const { error } = await ensureClient().from("system_rules").upsert({
    id: "default",
    default_emi_threshold: Number(rules.defaultThreshold) || defaultRules.defaultThreshold,
    quiet_hours_start: rules.contactEnd || "20:00",
    quiet_hours_end: rules.contactStart || "08:00",
    max_nudges_24h: Number(rules.maxNudges) || defaultRules.maxNudges,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) throw dbError(error);
}

async function writeChildRows(item) {
  const client = ensureClient();
  const notes = (item.notes || []).map((note) => ({
    id: note.id,
    case_id: item.id,
    author_role: note.authorRole || "Agent",
    language: note.language || item.language || "English",
    transcript: note.text || "",
    sentiment: note.sentiment || "Neutral",
    reason: note.reason || null,
    promised_date: note.promisedDate || null,
    created_at: note.at || new Date().toISOString(),
  }));
  if (notes.length) {
    const { error } = await client.from("borrower_notes").upsert(notes, { onConflict: "id" });
    if (error) throw dbError(error);
  }

  const visits = (item.visits || []).map((visit) => {
    const [lat, lng] = String(visit.coordinates || "").split(",").map(Number);
    return {
      id: visit.id,
      case_id: item.id,
      agent_name: item.agent || "Field Agent",
      lat: Number.isFinite(lat) ? lat : 19.076,
      lng: Number.isFinite(lng) ? lng : 72.8777,
      is_mock_gps: Boolean(visit.gpsFallback),
      synced_from_offline: Boolean(visit.syncedFromOffline),
      idempotency_key: visit.idempotencyKey || `visit-${visit.id}`,
      created_at: visit.at || new Date().toISOString(),
    };
  });
  if (visits.length) {
    const { error } = await client.from("visit_logs").upsert(visits, { onConflict: "idempotency_key" });
    if (error) throw dbError(error);
  }

  for (const payment of item.payments || []) {
    const row = {
      id: payment.id,
      case_id: item.id,
      amount: Number(payment.amount) || 0,
      method: payment.method || "Secure link",
      gateway_ref: payment.gatewayRef || null,
      status: payment.status,
      idempotency_key: payment.idempotencyKey || `payment-${payment.id}`,
      created_at: payment.createdAt || new Date().toISOString(),
    };
    const { error } = await client.from("payment_events").upsert(row, { onConflict: "idempotency_key" });
    if (error) throw dbError(error);
  }
}

async function writeCaseRecord(item) {
  const client = ensureClient();
  const { error } = await client.from("cases").upsert(toCaseRow(item), { onConflict: "id" });
  if (error) throw dbError(error);
  await writeChildRows(item);
}

export async function saveCaseRecord(item) {
  const previous = pendingCaseWrites.get(item.id) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => writeCaseRecord(item));
  pendingCaseWrites.set(item.id, current);
  try {
    await current;
  } finally {
    if (pendingCaseWrites.get(item.id) === current) pendingCaseWrites.delete(item.id);
  }
}

export async function insertCases(items) {
  if (!isSupabaseConfigured) return { inserted: items, rejected: [] };
  const client = ensureClient();
  const inserted = [];
  const rejected = [];
  for (const item of items) {
    const { error } = await client.from("cases").insert(toCaseRow(item));
    if (error?.code === "23505") {
      rejected.push({ item, reason: "Duplicate Loan Account ID" });
      continue;
    }
    if (error) {
      const failure = dbError(error);
      failure.partialInserted = inserted;
      throw failure;
    }
    inserted.push(item);
  }
  return { inserted, rejected };
}

export async function appendAuditLog(entry) {
  const { error } = await ensureClient().from("audit_logs").insert(toAuditRow(entry));
  if (error) throw dbError(error);
}

export async function replayMutation(mutation) {
  if (mutation.kind === "case_upsert") {
    try {
      return await saveCaseRecord(mutation.record);
    } catch (error) {
      if (error.code === "23505") return { duplicate: true };
      throw error;
    }
  }
  if (mutation.kind === "case_insert") {
    const result = await insertCases([mutation.record]);
    return result;
  }
  if (mutation.kind === "audit_log") {
    try {
      return await appendAuditLog(mutation.record);
    } catch (error) {
      if (error.code === "23505") return;
      throw error;
    }
  }
  if (mutation.kind === "system_rules") return saveRules(mutation.record);
  throw new Error(`Unsupported queued mutation: ${mutation.kind}`);
}

export function subscribeToChanges(onChange) {
  const client = ensureClient();
  const channel = client.channel(`credora-live-${Math.random().toString(36).slice(2)}`);
  ["cases", "audit_logs", "payment_events"].forEach((table) => {
    channel.on("postgres_changes", { event: "*", schema: "public", table }, (payload) => onChange(table, payload));
  });
  channel.subscribe((status) => {
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      console.error(`Supabase Realtime subscription ${status.toLowerCase()}.`);
    }
  });
  return () => { client.removeChannel(channel); };
}
