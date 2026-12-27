const delay = (duration = 320) => new Promise((resolve) => setTimeout(resolve, duration));

export const nowIso = () => new Date().toISOString();

export function auditEvent(agent, tool, reasoning, guardrail, action, caseId = null, level = "info") {
  return {
    id: `AUD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    timestamp: nowIso(),
    agent,
    tool,
    reasoning,
    guardrail,
    action,
    caseId,
    level,
  };
}

export function scoreCase(item) {
  const factors = [
    { label: "Days past due", points: Math.min(30, Math.round(item.dpd * 0.45)) },
    { label: "Missed EMIs", points: Math.min(25, item.emi * 6) },
    { label: "Amount due", points: item.amount >= 100000 ? 15 : item.amount >= 50000 ? 10 : 5 },
    { label: "Contact outcomes", points: Math.min(10, (item.contactOutcomes || []).filter((x) => /no answer|failed|dispute/i.test(x)).length * 5) },
    { label: "Broken promises", points: Math.min(15, (item.brokenPtps || 0) * 8) },
    { label: "Borrower note sentiment", points: ({ Distressed: 10, Negative: 8, Neutral: 3, Positive: 0 }[item.noteSentiment] ?? 0) },
  ];
  return { score: Math.min(100, factors.reduce((total, factor) => total + factor.points, 0)), factors };
}

export function classifySentiment(item) {
  if (item.noteSentiment === "Distressed") return "Distressed";
  if (item.noteSentiment === "Negative" || item.brokenPtps > 0) return "Negative";
  if (item.noteSentiment === "Positive" || item.contactOutcomes?.some((outcome) => /paid|promise|positive/i.test(outcome))) return "Positive";
  return "Neutral";
}

export function assignChannel(item) {
  return item.riskScore >= 65 || item.dpd >= 45 ? "Field Visit" : "Digital Self-Cure";
}

export function rebalanceAssignments(cases) {
  const workload = { "Nitin Shah": 0, "Ravi Patel": 0, "Asha Rao": 0 };
  const bucketWorkload = Object.fromEntries(Object.keys(workload).map((agent) => [agent, { "1-30": 0, "31-60": 0, "60+": 0 }]));
  const assigned = cases.map((item) => {
    if (item.status === "Paid") return item;
    const channel = assignChannel(item);
    if (channel !== "Field Visit") return { ...item, channel, agent: "Digital", nextAction: "Digital self-cure" };
    const postalBucket = Number(item.pincode?.slice(0, 2) || 0);
    const preferred = postalBucket >= 40 && postalBucket < 60 ? "Nitin Shah" : postalBucket >= 30 && postalBucket < 40 ? "Ravi Patel" : "Asha Rao";
    const dpdBucket = item.dpd > 60 ? "60+" : item.dpd > 30 ? "31-60" : "1-30";
    const candidates = Object.keys(workload).sort((a, b) => {
      const scoreA = workload[a] * 3 + bucketWorkload[a][dpdBucket] * 2 + (a === preferred ? 0 : 3);
      const scoreB = workload[b] * 3 + bucketWorkload[b][dpdBucket] * 2 + (b === preferred ? 0 : 3);
      return scoreA - scoreB;
    });
    const agent = candidates[0];
    workload[agent] += 1;
    bucketWorkload[agent][dpdBucket] += 1;
    return { ...item, channel, agent, nextAction: "Field visit" };
  });
  return assigned;
}

export async function runAutonomousCycle(cases, { quietHours = false, now = new Date() } = {}) {
  const trace = [];
  let processed = 0;
  await delay(240);
  const scoredCases = cases.map((item) => {
    const { score, factors } = scoreCase(item);
    const updated = { ...item, riskScore: score, riskFactors: factors, sentiment: classifySentiment(item) };
    processed += 1;
    trace.push(auditEvent("Risk & Sentiment Agent", "score_and_classify", `Scored ${item.id} from DPD, missed EMIs, amount, contact outcomes, broken PTPs and note sentiment.`, "Explainable weighted rules; score capped at 100.", `Risk score ${item.riskScore ?? 0} → ${score}; sentiment ${updated.sentiment}.`, item.id));
    return updated;
  });
  await delay(220);
  const routed = rebalanceAssignments(scoredCases);
  trace.push(auditEvent("Channel & Allocation Agent", "route_and_allocate", "High risk or 45+ DPD requires field capacity; lower risk routes to self-cure.", "Assignments balance PIN-code preference, 1–30 / 31–60 / 60+ DPD buckets, and agent workload.", "Refreshed channel and field assignments for the portfolio."));
  if (quietHours) {
    trace.push(auditEvent("Compliance & Guardrail Agent", "check_contact_window", `Current local time is ${now.toLocaleTimeString()}; simulated quiet hours are active.`, "Contact blocked outside 08:00–20:00; no outbound message executed.", "Blocked queued nudges; cases remain unchanged.", null, "blocked"));
  }
  return { cases: routed, trace, processed };
}

export async function ingestBatch(currentCases, incomingCases, defaultEmiThreshold) {
  await delay(260);
  const keys = new Set(currentCases.map((item) => String(item.accountId).trim().toLowerCase()));
  const accepted = [];
  const rejected = [];
  for (const raw of incomingCases) {
    const accountId = String(raw.accountId || raw.loanAccountId || raw.loan_account_id || "").trim();
    if (!accountId || keys.has(accountId.toLowerCase())) {
      rejected.push({ ...raw, rejectionReason: accountId ? "Duplicate loan account ID" : "Missing loan account ID" });
      continue;
    }
    keys.add(accountId.toLowerCase());
    const amount = Number(raw.amount ?? raw.amountDue ?? raw.amount_due ?? 0);
    const dpd = Number(raw.dpd ?? raw.daysPastDue ?? raw.days_past_due ?? 0);
    const emi = Number(raw.emi ?? raw.missedEmis ?? raw.missed_emis ?? 0);
    const base = {
      id: raw.id || `CRD-${accountId.replace(/\D/g, "").slice(-5) || Date.now().toString().slice(-5)}`,
      accountId,
      name: raw.name || raw.borrowerName || raw.borrower_name || "New borrower",
      phone: String(raw.phone || ""),
      initials: (raw.name || raw.borrowerName || "NB").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(),
      amount: Number.isFinite(amount) ? amount : 0,
      dpd: Number.isFinite(dpd) ? dpd : 0,
      emi: Number.isFinite(emi) ? emi : 0,
      pincode: String(raw.pincode || raw.pinCode || ""),
      city: raw.city || "Unknown city",
      state: raw.state || "Unknown state",
      language: raw.language || "English",
      contactOutcomes: [],
      brokenPtps: 0,
      noteSentiment: "Neutral",
      sentiment: "Neutral",
      riskScore: 0,
      riskFactors: [],
      channel: "",
      nextAction: "",
      agent: "",
      status: "Open",
      defaulted: emi >= defaultEmiThreshold,
      nudges: [],
      notes: [],
      visits: [],
      payments: [],
      ptps: [],
      disputes: [],
    };
    const scored = scoreCase(base);
    accepted.push({ ...base, riskScore: scored.score, riskFactors: scored.factors });
  }
  const routed = rebalanceAssignments([...currentCases, ...accepted]);
  return { cases: routed, accepted, rejected };
}

export function makeNudgeCopy(item, language = item.language) {
  const copy = {
    Hindi: `Namaste ${item.name}, aapke loan account mein ${item.dpd} din ka overdue hai. Surakshit payment link:`,
    Marathi: `Namaskar ${item.name}, aaplya loan khatyat ${item.dpd} divsanchi thakbaki aahe. Surakshit payment link:`,
    English: `Hello ${item.name}, your loan account has an overdue balance. Please review the secure payment link:`,
  };
  return copy[language] || copy.English;
}

export function inferBorrowerNote(text) {
  const lower = text.toLowerCase();
  const reason = /job|salary|work|नोकरी|पगार|काम/.test(lower) ? "Income disruption"
    : /medical|hospital|health|आजारी|दवाखाना/.test(lower) ? "Medical circumstances"
      : /dispute|wrong|गलत|चूक/.test(lower) ? "Amount dispute"
        : /family|घर|कुटुंब/.test(lower) ? "Family circumstances" : "Payment difficulty";
  const sentiment = /lost my job|job loss|salary delay|unable|problem|difficult|distress|cannot|medical|hospital|नाही|अडचण|परेशान|नोकरी गेली|पगार थांबला/.test(lower) ? "Distressed"
    : /paid|pay|tomorrow|soon|उद्या|भरणा|लवकर/.test(lower) ? "Positive" : "Neutral";
  const date = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/)?.[1] || text.match(/\b(tomorrow|उद्या)\b/i)?.[1] || "";
  return { reason, sentiment, promisedDate: date };
}

export async function simulateWebhook(payment) {
  await delay(550);
  return { ...payment, status: "Confirmed", gatewayRef: `GW-${Date.now().toString(36).toUpperCase()}`, confirmedAt: nowIso() };
}

export const isContactAllowed = ({
  quietHours,
  nudgeCount,
  contactStart = "08:00",
  contactEnd = "20:00",
  maxNudges = 2,
  closed = false,
  disputed = false,
  now = new Date(),
}) => {
  const [startHour, startMinute] = contactStart.split(":").map(Number);
  const [endHour, endMinute] = contactEnd.split(":").map(Number);
  const minuteOfDay = now.getHours() * 60 + now.getMinutes();
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  const inWindow = start < end ? minuteOfDay >= start && minuteOfDay < end
    : start > end ? minuteOfDay >= start || minuteOfDay < end
      : false;
  if (closed) return { allowed: false, reason: "Case is already gateway-confirmed paid; further collection contact is prohibited." };
  if (disputed) return { allowed: false, reason: "An open dispute requires manager review before further automated contact." };
  if (quietHours || !inWindow) return { allowed: false, reason: `Quiet hours are active (permitted window ${contactStart}–${contactEnd}).` };
  if (nudgeCount >= maxNudges) return { allowed: false, reason: `Frequency cap reached: maximum ${maxNudges} nudges in rolling 24 hours.` };
  return { allowed: true, reason: "Contact window and 24-hour frequency cap passed." };
};
