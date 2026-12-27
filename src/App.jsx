import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, ArrowRight, Bell, Bot, BriefcaseBusiness, Cloud, HeartPulse,
  Home, Menu, Moon, Network, RefreshCw, Search, Settings2, ShieldAlert, ShieldCheck,
  Sparkles, Upload, Wifi, WifiOff,
} from "lucide-react";
import AgentTracePanel from "./components/AgentTracePanel";
import CaseDrawer from "./components/CaseDrawer";
import DashboardView from "./components/DashboardView";
import SentimentView from "./components/SentimentView";
import { seedCases } from "./data/seedCases";
import {
  auditEvent, classifySentiment, ingestBatch, isContactAllowed, makeNudgeCopy, nowIso,
  rebalanceAssignments, runAutonomousCycle, scoreCase, simulateWebhook,
} from "./agents/orchestrator";
import {
  appendAuditLog, insertCases, isSupabaseConfigured, loadAuditLogs, loadCases,
  loadRules, replayMutation, saveCaseRecord, saveRules, subscribeToChanges,
} from "./lib/caseRepository";

const STORAGE_KEY = "credora-command-center-v1";
const ROLES = ["Agent", "Level-2 Manager", "Level-1 Manager", "Executive"];
const NAV_ITEMS = [
  ["Overview", Home], ["Case queue", BriefcaseBusiness], ["City & state mood", HeartPulse],
  ["Agent traces", Network],
];
const DEMO_BATCH = [
  { accountId: "LN-400070-48291", name: "Rajesh Kumar duplicate", amount: 184500, dpd: 68, emi: 4, pincode: "400070", city: "Mumbai", state: "Maharashtra", phone: "9876544821", language: "Hindi" },
  { accountId: "LN-400001-55021", name: "Kavita More", amount: 58200, dpd: 52, emi: 3, pincode: "400001", city: "Mumbai", state: "Maharashtra", phone: "9876505521", language: "Marathi" },
  { accountId: "LN-411014-55022", name: "Pranav Kulkarni", amount: 24900, dpd: 17, emi: 1, pincode: "411014", city: "Pune", state: "Maharashtra", phone: "9876505522", language: "Marathi" },
  { accountId: "LN-380006-55023", name: "Ayesha Mansuri", amount: 113400, dpd: 74, emi: 5, pincode: "380006", city: "Ahmedabad", state: "Gujarat", phone: "9876505523", language: "Hindi" },
];

function readSavedState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (saved && Array.isArray(saved.cases)) {
      const byId = new Map(saved.cases.map((item) => [item.id, item]));
      saved.offlineQueue = (saved.offlineQueue || []).map((entry) => {
        if (entry.kind && entry.record && entry.idempotency_key) return entry;
        const record = byId.get(entry.caseId);
        if (!record) return null;
        const key = entry.idempotency_key || entry.id || `SYNC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        return { ...entry, id: key, idempotency_key: key, kind: "case_upsert", record, queuedAt: entry.queuedAt || nowIso() };
      }).filter(Boolean);
      return saved;
    }
  } catch (error) {
    console.error("Credora local state could not be read:", error);
  }
  const scored = seedCases.map((item) => {
    const { score, factors } = scoreCase(item);
    return { ...item, riskScore: score, riskFactors: factors, sentiment: classifySentiment(item) };
  });
  return { cases: scored, trace: [], offline: false, offlineQueue: [], syncedIds: [], defaultThreshold: 3, quietHours: false, quietStart: "20:00", quietEnd: "08:00", contactStart: "08:00", contactEnd: "20:00", maxNudges: 2, autoPilot: false, processed: 0, complianceBlocks: 0 };
}

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("CSV needs a header row and at least one borrower row.");
  const headers = lines[0].split(",").map((value) => value.trim());
  return lines.slice(1).filter(Boolean).map((line) => {
    const values = line.split(",");
    return Object.fromEntries(headers.map((header, index) => [header, (values[index] || "").trim()]));
  });
}

export default function App() {
  const [saved, setSaved] = useState(readSavedState);
  const [dataMode, setDataMode] = useState(isSupabaseConfigured ? "Connecting…" : "Local Fallback");
  const [role, setRole] = useState("Executive");
  const [activeNav, setActiveNav] = useState("Overview");
  const [selectedCaseId, setSelectedCaseId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [search, setSearch] = useState("");
  const fileInput = useRef(null);
  const persistenceReady = useRef(false);
  const persistedCases = useRef(new Map());
  const persistedTraceIds = useRef(new Set());
  const persistedRules = useRef(null);
  const pendingCaseWrites = useRef(new Map());
  const canManage = role === "Level-1 Manager" || role === "Level-2 Manager" || role === "Executive";
  const allCases = saved.cases;
  const scopedCases = useMemo(() => {
    const visible = role === "Agent" ? allCases.filter((item) => item.agent === "Nitin Shah") : allCases;
    const query = search.trim().toLowerCase();
    return query ? visible.filter((item) => `${item.name} ${item.id} ${item.accountId}`.toLowerCase().includes(query)) : visible;
  }, [allCases, role, search]);
  const selectedCase = allCases.find((item) => item.id === selectedCaseId);
  const agentCaseIds = new Set(allCases.filter((item) => item.agent === "Nitin Shah").map((item) => item.id));
  const visibleTrace = role === "Agent"
    ? saved.trace.filter((entry) => entry.caseId && agentCaseIds.has(entry.caseId))
    : saved.trace;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch (error) {
      console.error("Credora local state could not be persisted:", error);
    }
  }, [saved]);

  const enqueueMutation = (kind, record, caseId = null) => {
    const key = `SYNC-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const mutation = { id: key, idempotency_key: key, kind, caseId, record, queuedAt: nowIso() };
    setSaved((current) => current.offlineQueue.some((entry) => entry.idempotency_key === key)
      ? current
      : { ...current, offlineQueue: [...current.offlineQueue, mutation] });
  };
  const updateCase = (caseId, updater) => setSaved((current) => ({
    ...current,
    cases: current.cases.map((item) => item.id === caseId ? updater(item) : item),
  }));
  const log = (entry) => setSaved((current) => ({ ...current, trace: [entry, ...current.trace].slice(0, 100) }));
  const addTrace = (agent, tool, reasoning, guardrail, action, caseId, level = "info") => log(auditEvent(agent, tool, reasoning, guardrail, action, caseId, level));

  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    const initialize = async () => {
      if (!isSupabaseConfigured) {
        persistedCases.current = new Map(saved.cases.map((item) => [item.id, JSON.stringify(item)]));
        persistedTraceIds.current = new Set(saved.trace.map((entry) => entry.id));
        persistedRules.current = JSON.stringify({
          defaultThreshold: saved.defaultThreshold,
          contactStart: saved.contactStart,
          contactEnd: saved.contactEnd,
          maxNudges: saved.maxNudges,
        });
        persistenceReady.current = true;
        return;
      }
      try {
        let [remoteCases, remoteTrace, rules] = await Promise.all([loadCases(), loadAuditLogs(), loadRules()]);
        if (!remoteCases.length) {
          const seeded = await insertCases(saved.cases);
          remoteCases = seeded.inserted;
        }
        if (!active) return;
        const initialCases = remoteCases.length ? remoteCases : saved.cases;
        persistedCases.current = new Map(initialCases.map((item) => [item.id, JSON.stringify(item)]));
        persistedTraceIds.current = new Set(remoteTrace.map((entry) => entry.id));
        persistedRules.current = JSON.stringify(rules);
        persistenceReady.current = true;
        setSaved((current) => ({
          ...current,
          cases: initialCases,
          trace: remoteTrace.length ? [...remoteTrace, ...current.trace.filter((entry) => !remoteTrace.some((remote) => remote.id === entry.id))].slice(0, 100) : current.trace,
          defaultThreshold: rules.defaultThreshold,
          contactStart: rules.contactStart,
          contactEnd: rules.contactEnd,
          maxNudges: rules.maxNudges,
        }));
        setDataMode("Live Supabase");
        unsubscribe = subscribeToChanges(async () => {
          try {
            const [latestCases, latestTrace] = await Promise.all([loadCases(), loadAuditLogs()]);
            if (!active) return;
            setSaved((current) => {
              const pendingCaseIds = new Set([
                ...current.offlineQueue.map((entry) => entry.caseId).filter(Boolean),
                ...pendingCaseWrites.current.keys(),
              ]);
              const merged = [...latestCases.filter((item) => !pendingCaseIds.has(item.id))];
              current.cases.filter((item) => pendingCaseIds.has(item.id)).forEach((item) => merged.push(item));
              const localPendingTrace = current.trace.filter((entry) => !latestTrace.some((remote) => remote.id === entry.id));
              persistedCases.current = new Map(merged.map((item) => [item.id, JSON.stringify(item)]));
              persistedTraceIds.current = new Set([...latestTrace, ...localPendingTrace].map((entry) => entry.id));
              return { ...current, cases: merged, trace: [...latestTrace, ...localPendingTrace].slice(0, 100) };
            });
            setDataMode("Live Supabase");
          } catch (error) {
            console.error("Supabase Realtime refresh failed:", error);
          }
        });
      } catch (error) {
        console.error("Supabase bootstrap failed; using the local cache:", error);
        if (!active) return;
        persistedCases.current = new Map(saved.cases.map((item) => [item.id, JSON.stringify(item)]));
        persistedTraceIds.current = new Set(saved.trace.map((entry) => entry.id));
        persistedRules.current = JSON.stringify({
          defaultThreshold: saved.defaultThreshold,
          contactStart: saved.contactStart,
          contactEnd: saved.contactEnd,
          maxNudges: saved.maxNudges,
        });
        persistenceReady.current = true;
        setDataMode("Local Fallback");
      }
    };
    initialize();
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!persistenceReady.current) return;
    const changed = saved.cases.filter((item) => persistedCases.current.get(item.id) !== JSON.stringify(item));
    saved.cases.forEach((item) => persistedCases.current.set(item.id, JSON.stringify(item)));
    if (!changed.length) return;
    changed.forEach((item) => {
      if (saved.offline) {
        enqueueMutation("case_upsert", item, item.id);
        return;
      }
      if (!isSupabaseConfigured) return;
      pendingCaseWrites.current.set(item.id, (pendingCaseWrites.current.get(item.id) || 0) + 1);
      saveCaseRecord(item).then(() => setDataMode("Live Supabase")).catch((error) => {
        console.error("Supabase case write failed; change queued locally:", error);
        setDataMode("Local Fallback");
        enqueueMutation("case_upsert", item, item.id);
      }).finally(() => {
        const remaining = (pendingCaseWrites.current.get(item.id) || 1) - 1;
        if (remaining > 0) pendingCaseWrites.current.set(item.id, remaining);
        else pendingCaseWrites.current.delete(item.id);
      });
    });
  }, [saved.cases, saved.offline]);

  useEffect(() => {
    if (!persistenceReady.current) return;
    const unseen = saved.trace.filter((entry) => !persistedTraceIds.current.has(entry.id));
    unseen.forEach((entry) => persistedTraceIds.current.add(entry.id));
    unseen.forEach((entry) => {
      if (saved.offline) {
        enqueueMutation("audit_log", entry, entry.caseId);
        return;
      }
      if (!isSupabaseConfigured) return;
      appendAuditLog(entry).then(() => setDataMode("Live Supabase")).catch((error) => {
        console.error("Supabase audit append failed; event queued locally:", error);
        setDataMode("Local Fallback");
        enqueueMutation("audit_log", entry, entry.caseId);
      });
    });
  }, [saved.trace, saved.offline]);

  useEffect(() => {
    if (!persistenceReady.current) return;
    const rules = {
      defaultThreshold: saved.defaultThreshold,
      contactStart: saved.contactStart,
      contactEnd: saved.contactEnd,
      maxNudges: saved.maxNudges,
    };
    const serialized = JSON.stringify(rules);
    if (persistedRules.current === null) {
      persistedRules.current = serialized;
      return;
    }
    if (persistedRules.current === serialized) return;
    persistedRules.current = serialized;
    if (saved.offline) {
      enqueueMutation("system_rules", rules);
      return;
    }
    if (!isSupabaseConfigured) return;
    saveRules(rules).then(() => setDataMode("Live Supabase")).catch((error) => {
      console.error("Supabase rule update failed; change queued locally:", error);
      setDataMode("Local Fallback");
      enqueueMutation("system_rules", rules);
    });
  }, [saved.defaultThreshold, saved.contactStart, saved.contactEnd, saved.maxNudges, saved.offline]);

  const runCycle = async () => {
    if (busy || !canManage) return;
    setBusy(true);
    try {
      const result = await runAutonomousCycle(allCases, { quietHours: saved.quietHours });
      setSaved((current) => ({
        ...current,
        cases: result.cases,
        trace: [...result.trace.reverse(), ...current.trace].slice(0, 100),
        processed: current.processed + result.processed,
        complianceBlocks: current.complianceBlocks + (saved.quietHours ? 1 : 0),
      }));
    } catch (error) {
      addTrace("Orchestrator", "run_autonomous_cycle", "The cycle encountered an execution error.", "No case update was committed.", error.message, null, "blocked");
    } finally {
      setBusy(false);
    }
  };

  const ingest = async (rows = DEMO_BATCH, source = "realistic demo batch") => {
    if (!canManage) return;
    setBusy(true);
    try {
      const result = await ingestBatch(allCases, rows, saved.defaultThreshold);
      let accepted = result.accepted;
      let rejected = result.rejected;
      if (isSupabaseConfigured && !saved.offline && accepted.length) {
        try {
          const inserted = await insertCases(accepted);
          accepted = inserted.inserted;
          rejected = [...rejected, ...inserted.rejected.map(({ item }) => item)];
        } catch (error) {
          const insertedIds = new Set((error.partialInserted || []).map((item) => item.id));
          setDataMode("Local Fallback");
          console.error("Supabase intake failed; accepted records remain in the local case store:", error);
          result.accepted.filter((item) => !insertedIds.has(item.id)).forEach((item) => enqueueMutation("case_insert", item, item.id));
        }
      }
      const mergedCases = [...allCases.filter((item) => !accepted.some((newItem) => newItem.id === item.id)), ...accepted];
      setSaved((current) => ({ ...current, cases: mergedCases }));
      addTrace("Intake & Default Classifier Agent", "ingest_overdue_batch", `Read ${rows.length} records from ${source}; matched unique key Loan Account ID.`, `Rejected ${rejected.length} missing or duplicate account ID(s); default rule is ≥ ${saved.defaultThreshold} missed EMIs.`, `Accepted ${accepted.length}; rejected ${rejected.length}. ${accepted.filter((item) => item.defaulted).length} new cases classified as default.`);
      if (rejected.length) {
        addTrace("Intake & Default Classifier Agent", "duplicate_exception_queue", "Duplicate account identifiers must not create another shared case.", "Duplicate records were isolated from the active portfolio.", `Exception queue: ${rejected.map((item) => item.accountId || "missing ID").join(", ")}`, null, "blocked");
      }
    } catch (error) {
      addTrace("Intake & Default Classifier Agent", "ingest_overdue_batch", "Batch validation failed before write.", "No partial write was committed.", error.message, null, "blocked");
    } finally {
      setBusy(false);
    }
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const rows = file.name.toLowerCase().endsWith(".json") ? JSON.parse(text) : parseCsv(text);
      if (!Array.isArray(rows)) throw new Error("JSON batch must contain an array of cases.");
      await ingest(rows, file.name);
    } catch (error) {
      addTrace("Intake & Default Classifier Agent", "validate_uploaded_batch", "Could not safely parse the uploaded file.", "Invalid input was rejected; current cases were not changed.", error.message, null, "blocked");
    } finally {
      event.target.value = "";
    }
  };

  const setThreshold = (value) => {
    if (!canManage) return;
    const threshold = Number(value);
    setSaved((current) => ({
      ...current,
      defaultThreshold: threshold,
      cases: current.cases.map((item) => ({ ...item, defaulted: item.emi >= threshold })),
    }));
    addTrace("Intake & Default Classifier Agent", "apply_default_rule", "Manager changed the missed-EMI threshold.", "Classification rule is applied consistently to every current case.", `Default classification recalculated: ≥ ${threshold} missed EMIs.`, null, "warning");
  };

  const updateContactSetting = (key, value) => {
    if (!canManage) return;
    const setting = key === "maxNudges" ? Math.max(1, Math.min(5, Number(value) || 1)) : value;
    setSaved((current) => ({ ...current, [key]: setting }));
    addTrace("Compliance & Guardrail Agent", "update_contact_policy", "Manager adjusted the permitted contact policy.", "New policy is applied by the guardrail before every outbound action.", `${key === "maxNudges" ? "Maximum nudges per rolling 24 hours" : key === "contactStart" ? "Contact window opens" : "Contact window closes"}: ${setting}.`, null, "warning");
  };

  const toggleOffline = async () => {
    if (!saved.offline && !canManage && role !== "Agent") return;
    if (saved.offline) {
      if (!isSupabaseConfigured) {
        setSaved((current) => ({ ...current, offline: false }));
        addTrace("Offline Sync Agent", "sync_queued_actions", "Offline mode was disabled without a configured shared database.", "Queued local mutations were retained; no remote sync was falsely reported.", `${saved.offlineQueue.length} mutation(s) remain in the local fallback queue.`, "warning");
        return;
      }
      setBusy(true);
      const ordered = [...saved.offlineQueue].sort((left, right) => new Date(left.queuedAt) - new Date(right.queuedAt));
      const remaining = [];
      let synced = 0;
      for (let index = 0; index < ordered.length; index += 1) {
        try {
          await replayMutation(ordered[index]);
          synced += 1;
        } catch (error) {
          console.error("Offline mutation sync failed; retaining this and later queue entries:", error);
          remaining.push(...ordered.slice(index));
          break;
        }
      }
      let refreshedCases = null;
      if (synced && !remaining.length) {
        try {
          refreshedCases = await loadCases();
          persistedCases.current = new Map(refreshedCases.map((item) => [item.id, JSON.stringify(item)]));
        } catch (error) {
          console.error("Synced portfolio refresh failed:", error);
        }
      }
      setSaved((current) => ({
        ...current,
        offline: false,
        offlineQueue: remaining,
        cases: refreshedCases || current.cases,
        syncedIds: [...current.syncedIds, ...ordered.slice(0, synced).map((item) => item.id)],
      }));
      setDataMode(remaining.length ? "Local Fallback" : "Live Supabase");
      addTrace("Offline Sync Agent", "sync_queued_actions", `Replayed ${synced} locally queued mutation(s).`, "Stable idempotency keys prevent duplicate notes, visits, payment events, and case inserts.", `${synced} mutation(s) synchronized${remaining.length ? ` · ${remaining.length} retained for retry` : ""}.`, null, remaining.length ? "warning" : "info");
      setBusy(false);
    } else {
      setSaved((current) => ({ ...current, offline: true }));
      addTrace("Offline Sync Agent", "enable_offline_mode", "Field connectivity is unavailable or offline simulation was requested.", "New activity will be queued locally and deduplicated at sync.", "Offline mode enabled.");
    }
  };

  const getCoordinates = () => new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ lat: 19.076, lng: 72.8777, fallback: true });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ lat: coords.latitude, lng: coords.longitude, fallback: false }),
      () => resolve({ lat: 19.076, lng: 72.8777, fallback: true }),
      { timeout: 3500, maximumAge: 60000 },
    );
  });

  const action = async (kind, caseId, payload = {}) => {
    if (busy && ["webhook", "payment", "nudge", "call", "visit"].includes(kind)) return;
    const item = allCases.find((entry) => entry.id === caseId);
    if (!item) return;
    if (kind === "notice") {
      addTrace("Borrower Note Agent", "speech_to_text_fallback", "Browser speech recognition is unavailable.", "No transcript was fabricated; typed note remains available.", payload.message, caseId, "warning");
      return;
    }
    if (kind === "reassign") {
      if (!canManage) return;
      const options = ["Nitin Shah", "Ravi Patel", "Asha Rao"].filter((agent) => agent !== item.agent);
      const newAgent = options[(options.indexOf(item.agent) + 1 + options.length) % options.length] || options[0];
      updateCase(caseId, (current) => ({ ...current, agent: newAgent, channel: "Field Visit", nextAction: "Manager reassignment" }));
      addTrace("Channel & Allocation Agent", "manager_reassignment", `Manager reassigned ${item.id} based on current workload and territory.`, "Manager permission required; original case ID preserved.", `Assigned ${newAgent} · PIN ${item.pincode} · ${item.dpd} DPD bucket.`, caseId, "warning");
      return;
    }
    if (kind === "nudge" || kind === "call") {
      const recentCount = (item.nudges || []).filter((nudge) => Date.now() - new Date(nudge.at).getTime() < 86400000).length;
      const check = isContactAllowed({
        quietHours: saved.quietHours,
        nudgeCount: kind === "nudge" ? recentCount : 0,
        contactStart: saved.contactStart || "08:00",
        contactEnd: saved.contactEnd || "20:00",
        maxNudges: saved.maxNudges || 2,
        closed: item.status === "Paid",
        disputed: item.disputes?.some((dispute) => dispute.status === "Open"),
      });
      if (!check.allowed) {
        setSaved((current) => ({ ...current, complianceBlocks: current.complianceBlocks + 1 }));
        addTrace("Compliance & Guardrail Agent", "intercept_outbound_contact", `A ${kind === "call" ? "phone call" : payload.channel || "WhatsApp"} contact was requested for ${item.id}.`, check.reason, "Blocked before dispatch; no borrower contact occurred.", caseId, "blocked");
        return;
      }
      setBusy(true);
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (kind === "call") {
        const call = { id: `CALL-${Date.now()}`, at: nowIso(), outcome: "Call logged" };
        updateCase(caseId, (current) => ({ ...current, calls: [...(current.calls || []), call], contactOutcomes: [...(current.contactOutcomes || []), call.outcome] }));
        addTrace("Field Contact Agent", "log_borrower_call", "Agent initiated a borrower call from the shared case record.", check.reason, `Call attempt logged at ${new Date(call.at).toLocaleTimeString()}.`, caseId);
        setBusy(false);
        return;
      }
      const language = payload.language || item.language;
      const copy = makeNudgeCopy(item, language);
      const paymentLink = `https://pay.credora.demo/${encodeURIComponent(item.id)}`;
      const nudge = { id: `NUD-${Date.now()}`, at: nowIso(), channel: payload.channel || "WhatsApp", language, copy: `${copy} ${paymentLink}`, paymentLink };
      updateCase(caseId, (current) => ({ ...current, nudges: [...(current.nudges || []), nudge], contactOutcomes: [...(current.contactOutcomes || []), `${nudge.channel} delivered`] }));
      addTrace("Nudge & Negotiation Agent", "compose_and_dispatch_nudge", `Selected ${language} from borrower preference; generated contextual ${nudge.channel} copy and secure demo payment link.`, check.reason, `Message preview: “${copy}” Link: ${paymentLink}`, caseId);
      setBusy(false);
      return;
    }
    if (kind === "visit") {
      if (item.status === "Paid") {
        addTrace("Field Activity Agent", "block_closed_case_visit", "The shared case is already gateway-confirmed paid.", "Closed cases do not receive further collection visits.", "Check-in was not recorded.", caseId, "blocked");
        return;
      }
      setBusy(true);
      const coords = await getCoordinates();
      const visitId = `VIS-${Date.now()}`;
      const visit = { id: visitId, idempotencyKey: `visit-${item.id}-${visitId}`, at: nowIso(), coordinates: `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`, location: coords.fallback ? `Demo GPS fallback · ${item.city}` : `${item.city} GPS check-in`, gpsFallback: coords.fallback };
      updateCase(caseId, (current) => ({ ...current, visits: [...(current.visits || []), visit], status: current.status === "Open" ? "In progress" : current.status }));
      addTrace("Field Activity Agent", "geolocation_check_in", "Agent requested a timestamped arrival record.", "GPS permission unavailable: documented demo coordinates used; no silent GPS claim.", `${visit.location} at ${new Date(visit.at).toLocaleString()} · ${visit.coordinates}`, caseId, coords.fallback ? "warning" : "info");
      setBusy(false);
      return;
    }
    if (kind === "note") {
      const note = { id: `NOTE-${Date.now()}`, at: nowIso(), text: payload.text, language: payload.language, reason: payload.analysis.reason, sentiment: payload.analysis.sentiment, promisedDate: payload.analysis.promisedDate };
      const updated = { ...item, notes: [...(item.notes || []), note], noteSentiment: note.sentiment, sentiment: classifySentiment({ ...item, noteSentiment: note.sentiment }) };
      const { score, factors } = scoreCase(updated);
      const promisedDate = note.promisedDate.toLowerCase() === "tomorrow" || note.promisedDate === "उद्या"
        ? new Date(Date.now() + 86400000).toISOString().slice(0, 10)
        : note.promisedDate;
      const newPtp = promisedDate ? { id: `PTP-${Date.now()}`, dueDate: promisedDate, status: "Active", createdAt: nowIso(), source: "Borrower note" } : null;
      updateCase(caseId, (current) => ({
        ...current,
        notes: [...(current.notes || []), note],
        ptps: newPtp ? [...(current.ptps || []), newPtp] : (current.ptps || []),
        noteSentiment: note.sentiment,
        sentiment: updated.sentiment,
        riskScore: score,
        riskFactors: factors,
      }));
      addTrace("Borrower Note & Sentiment Agent", "save_timestamped_borrower_note", `Saved original borrower words in ${note.language}; extracted ${note.reason}, ${note.sentiment.toLowerCase()} sentiment${promisedDate ? ` and PTP date ${promisedDate}` : ""}.`, "Original transcript preserved; derived tags do not replace borrower statement.", `Timestamped note saved; risk score ${item.riskScore} → ${score}${newPtp ? `; PTP ${promisedDate} tracked` : ""}.`, caseId);
      return;
    }
    if (kind === "ptp") {
      if (item.status === "Paid") {
        addTrace("Nudge & Negotiation Agent", "block_post_payment_promise", "The shared case is already gateway-confirmed paid.", "Closed cases do not accept new collection promises.", "PTP was not created.", caseId, "blocked");
        return;
      }
      const ptp = { id: `PTP-${Date.now()}`, dueDate: payload.dueDate, status: "Active", createdAt: nowIso() };
      updateCase(caseId, (current) => ({ ...current, ptps: [...(current.ptps || []), ptp] }));
      addTrace("Nudge & Negotiation Agent", "track_promise_to_pay", "Recorded the agreed payment date on the shared case.", "Promise is tracked as an intent; it is not represented as a received payment.", `PTP committed for ${ptp.dueDate}.`, caseId);
      return;
    }
    if (kind === "broken-ptp") {
      if (item.status === "Paid") {
        addTrace("Escalation & Learning Loop Agent", "block_closed_case_escalation", "The shared case is already gateway-confirmed paid.", "Verified closure is terminal; no new default escalation was applied.", "Case remains Paid and unchanged.", caseId, "blocked");
        return;
      }
      const updated = { ...item, brokenPtps: (item.brokenPtps || 0) + 1, status: "Escalated", disputes: [...(item.disputes || []), { reason: "Borrower dispute option available", status: "Open", at: nowIso() }], ptps: (item.ptps || []).map((ptp) => ptp.status === "Active" ? { ...ptp, status: "Broken" } : ptp) };
      const before = item.riskScore || scoreCase(item).score;
      const { score, factors } = scoreCase(updated);
      updateCase(caseId, (current) => ({ ...updated, notes: current.notes || [], riskScore: score, riskFactors: factors }));
      addTrace("Escalation & Learning Loop Agent", "detect_broken_ptp_and_escalate", "Promise due date passed with no verified payment; eligible for manager escalation.", "No case is closed; an open dispute route is attached for review.", `Escalated to Level-1/Level-2 manager. Dispute option logged. Score updated ${before} → ${score} due to broken PTP.`, caseId, "warning");
      return;
    }
    if (kind === "payment") {
      if (item.status === "Paid" || item.payments?.length) {
        addTrace("Payment Confirmation Agent", "enforce_payment_idempotency", "A payment attempt already exists for this case.", "Duplicate posting blocked; existing payment remains authoritative.", "No duplicate payment intent was created.", caseId, "blocked");
        return;
      }
      setBusy(true);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const paymentId = `PAY-${Date.now()}`;
      const payment = { id: paymentId, amount: item.amount, method: payload.method, status: "Pending Gateway Confirmation", createdAt: nowIso(), idempotencyKey: `payment-${item.id}-${paymentId}` };
      updateCase(caseId, (current) => ({ ...current, payments: [payment], status: "Pending Gateway Confirmation" }));
      addTrace("Payment Confirmation Agent", "create_payment_intent", "Borrower/agent initiated a simulated payment capture or secure payment link.", "Payment stays pending; case cannot be marked paid until gateway confirmation.", `${payload.method} intent ${payment.id} created for ₹${item.amount.toLocaleString("en-IN")}.`, caseId, "warning");
      setBusy(false);
      return;
    }
    if (kind === "webhook") {
      const pending = item.payments?.find((payment) => payment.id === payload.paymentId && payment.status === "Pending Gateway Confirmation");
      if (!pending) {
        addTrace("Payment Confirmation Agent", "reject_duplicate_or_stale_webhook", "Webhook references no pending payment intent.", "Idempotency gate rejects duplicate or stale callback.", "No state change; existing confirmed receipt remains unchanged.", caseId, "blocked");
        return;
      }
      setBusy(true);
      const confirmed = await simulateWebhook(pending);
      updateCase(caseId, (current) => {
        if (current.status === "Paid" || current.payments?.some((payment) => payment.gatewayRef === confirmed.gatewayRef)) return current;
        return { ...current, payments: current.payments.map((payment) => payment.id === confirmed.id ? confirmed : payment), status: "Paid", contactOutcomes: [...(current.contactOutcomes || []), "Payment gateway confirmed"] };
      });
      addTrace("Payment Confirmation Agent", "verify_gateway_webhook", "Simulated signed gateway callback matched the pending payment intent.", "Idempotency key verified; duplicate webhook cannot double-post.", `Payment confirmed · receipt ${confirmed.gatewayRef} · ₹${confirmed.amount.toLocaleString("en-IN")}.`, caseId);
      setBusy(false);
    }
  };

  const toggleQuiet = () => {
    const next = !saved.quietHours;
    setSaved((current) => ({ ...current, quietHours: next }));
    addTrace("Compliance & Guardrail Agent", "toggle_quiet_hours_simulation", "A judge-visible quiet-hours scenario was requested.", "Outbound contact checks are enforced at dispatch, not just displayed.", next ? "Quiet-hours simulation ON; all outbound contact requests will be blocked." : "Quiet-hours simulation OFF; real 08:00–20:00 contact window still enforced.", null, next ? "warning" : "info");
  };
  const toggleAutoPilot = () => {
    if (!canManage) return;
    const next = !saved.autoPilot;
    setSaved((current) => ({ ...current, autoPilot: next }));
    addTrace("Autonomous Orchestrator", "toggle_auto_pilot", "Operator changed the automation mode.", "Human override remains available; contact guardrails remain mandatory.", next ? "Auto-Pilot enabled. Agent cycle will run every 30 seconds." : "Auto-Pilot paused.");
  };

  useEffect(() => {
    if (!saved.autoPilot || !canManage) return undefined;
    const timer = window.setInterval(() => {
      runAutonomousCycle(allCases, { quietHours: saved.quietHours }).then((result) => {
        setSaved((current) => ({
          ...current,
          cases: result.cases,
          trace: [...result.trace.reverse(), ...current.trace].slice(0, 100),
          processed: current.processed + result.processed,
          complianceBlocks: current.complianceBlocks + (saved.quietHours ? 1 : 0),
        }));
      }).catch((error) => console.error("Auto-Pilot cycle failed:", error));
    }, 30000);
    return () => window.clearInterval(timer);
  }, [saved.autoPilot, saved.quietHours, canManage, allCases]);

  const title = activeNav === "Overview" ? "Command overview" : activeNav;
  return (
    <div className="command-app">
      <aside className={`sidebar ${mobileNavOpen ? "open" : ""}`}>
        <div className="brand"><div className="brand-mark"><ShieldCheck size={20} /></div><div><strong>CREDORA</strong><span>RECOVERY INTELLIGENCE</span></div></div>
        <div className="workspace-label">QUASAR 5.0 <span>PS01</span></div>
        <nav className="nav-list" aria-label="Command center navigation">
          {NAV_ITEMS.map(([label, Icon]) => <button key={label} className={`nav-item ${activeNav === label ? "active" : ""}`} onClick={() => { setActiveNav(label); setMobileNavOpen(false); }}><Icon size={17} /><span>{label}</span>{label === "Case queue" && <b>{scopedCases.length}</b>}</button>)}
        </nav>
        <div className="sidebar-section-label">OPERATIONS</div>
        <button className={`nav-item ${activeNav === "Field activity" ? "active" : ""}`} onClick={() => setActiveNav("Field activity")}><MapMarkerIcon /><span>Field activity</span><i className="nav-live-dot" /></button>
        <button className={`nav-item ${activeNav === "Payments" ? "active" : ""}`} onClick={() => setActiveNav("Payments")}><WalletIcon /><span>Payment ledger</span></button>
        <div className="sidebar-bottom">
          <div className="sidebar-health"><span><span className="health-dot" />Service health</span><strong>All systems nominal</strong></div>
          <div className="sidebar-user"><div className="sidebar-avatar">AS</div><div><strong>Arjun Shah</strong><span>North Region</span></div><Settings2 size={16} /></div>
          <span className="sidebar-version">CREDORA RECOVERY OS · DEMO BUILD</span>
        </div>
      </aside>
      {mobileNavOpen && <button className="nav-backdrop" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation" />}

      <main className="main">
        <header className="topbar">
          <button className="icon-button menu-button" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu size={19} /></button>
          <div className="breadcrumbs"><span>Recover-IQ</span><span>/</span><strong>{title}</strong></div>
          <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find borrower or case..." /><kbd>⌘ K</kbd></label>
          <div className="top-actions">
            <button className={`offline-button ${saved.offline ? "is-offline" : ""}`} onClick={toggleOffline}><span>{saved.offline ? <WifiOff size={15} /> : <Wifi size={15} />}</span>{saved.offline ? "Offline" : "Online"}{saved.offlineQueue.length > 0 && <b>{saved.offlineQueue.length}</b>}</button>
            <button className="icon-button notification-button" aria-label="Notifications"><Bell size={17} /><i /></button>
            <select className="role-picker" value={role} onChange={(event) => setRole(event.target.value)} aria-label="Role-based access">
              {ROLES.map((option) => <option key={option}>{option}</option>)}
            </select>
          </div>
        </header>

        <section className="pulse-bar">
          <div className="pulse-intro"><span className="pulse-orb"><Bot size={17} /></span><div><strong>LIVE AGENT PULSE</strong><span>{saved.autoPilot ? "AUTO-PILOT ACTIVE" : "HUMAN-IN-THE-LOOP"}</span></div></div>
          <div className="pulse-stat"><i className="mint" /><span>Agents active</span><b>{saved.autoPilot ? "06" : "04"}</b></div>
          <div className="pulse-stat"><Activity size={15} /><span>Cases processed</span><b>{saved.processed.toLocaleString("en-IN")}</b></div>
          <div className="pulse-stat blocked-stat"><ShieldAlert size={15} /><span>Compliance blocks</span><b>{saved.complianceBlocks}</b></div>
          <div className={`pulse-stat ${saved.offlineQueue.length ? "queue-pulse" : ""}`}><Cloud size={15} /><span>Offline sync</span><b>{saved.offlineQueue.length} pending</b></div>
          <div className={`pulse-mode ${dataMode === "Live Supabase" ? "connected" : ""}`} title={dataMode}><i />{dataMode}</div>
          <div className="pulse-controls">
            <button className={`autopilot-toggle ${saved.autoPilot ? "enabled" : ""}`} onClick={toggleAutoPilot} disabled={!canManage} aria-pressed={saved.autoPilot}><span />Auto-Pilot</button>
            <button className="cycle-button" onClick={runCycle} disabled={busy || !canManage}><Sparkles size={15} />{busy ? "Agents working…" : "Run Autonomous Cycle"}</button>
          </div>
        </section>

        <div className="content">
          <section className="page-heading">
            <div><p className="eyebrow">{new Date().toLocaleDateString("en-IN", { weekday: "long", day: "2-digit", month: "long" }).toUpperCase()} · MUMBAI PORTFOLIO</p><h1>{activeNav === "Overview" ? "Recovery command center" : activeNav}</h1><p>{activeNav === "Overview" ? "One shared case record. Explainable decisions. Verified recovery." : "Live operational view · Shared portfolio data with role-based access controls."}</p></div>
            <div className="heading-actions">
              <button className={`guardrail-chip ${saved.quietHours ? "active" : ""}`} onClick={toggleQuiet}><Moon size={14} />Simulate Quiet Hours <i /></button>
              <details className="contact-settings"><summary>Quiet hrs {saved.contactEnd || "20:00"}–{saved.contactStart || "08:00"}</summary><label>Contact allowed from <input type="time" value={saved.contactStart || "08:00"} disabled={!canManage} onChange={(event) => updateContactSetting("contactStart", event.target.value)} /></label><label>Contact allowed until <input type="time" value={saved.contactEnd || "20:00"} disabled={!canManage} onChange={(event) => updateContactSetting("contactEnd", event.target.value)} /></label><label>Max nudges / 24h <input type="number" min="1" max="5" value={saved.maxNudges || 2} disabled={!canManage} onChange={(event) => updateContactSetting("maxNudges", event.target.value)} /></label></details>
              <button className="ingest-button" onClick={() => fileInput.current?.click()} disabled={busy || !canManage}><Upload size={15} />Ingest Overdue Batch</button>
              <input ref={fileInput} type="file" accept=".csv,.json,application/json,text/csv" hidden onChange={handleFile} />
              <button className="sample-button" onClick={() => ingest()} disabled={busy || !canManage}><RefreshCw size={14} />Sample batch</button>
            </div>
          </section>

          <section className="rule-panel">
            <div><span className="rule-icon"><Settings2 size={15} /></span><div><strong>Configurable default rule</strong><small>Reclassifies the shared portfolio instantly</small></div></div>
            <input type="range" min="1" max="6" value={saved.defaultThreshold} onChange={(event) => setThreshold(event.target.value)} disabled={!canManage} aria-label="Default after missed EMI threshold" />
            <b className="threshold-value">≥ {saved.defaultThreshold} missed EMIs</b>
            <span className="default-count"><AlertTriangle size={13} />{allCases.filter((item) => item.defaulted).length} defaults flagged</span>
          </section>

          {activeNav === "Overview" && <DashboardView cases={scopedCases} onOpenCase={(item) => setSelectedCaseId(item.id)} role={role} />}
          {activeNav === "City & state mood" && <SentimentView cases={scopedCases} />}
          {activeNav === "Agent traces" && <AgentTracePanel trace={visibleTrace} />}
          {(activeNav === "Case queue" || activeNav === "Field activity" || activeNav === "Payments") && <CaseQueue cases={scopedCases} activeNav={activeNav} role={role} onOpenCase={(item) => setSelectedCaseId(item.id)} />}

          {activeNav !== "Agent traces" && <AgentTracePanel trace={visibleTrace} />}
          <div className="footer-line"><ShieldCheck size={13} /> Changes are cached locally{dataMode === "Live Supabase" ? " and shared through Supabase" : " · Supabase is not connected"}; actions are audit-trailed. Message sending, payment gateway and webhook are simulated.</div>
        </div>
      </main>
      {selectedCase && <CaseDrawer item={selectedCase} role={role} defaultThreshold={saved.defaultThreshold} offline={saved.offline} busy={busy} onClose={() => setSelectedCaseId(null)} onAction={action} />}
    </div>
  );
}

function CaseQueue({ cases, activeNav, role, onOpenCase }) {
  const rows = activeNav === "Field activity" ? cases.filter((item) => item.channel === "Field Visit") : activeNav === "Payments" ? cases.filter((item) => item.payments?.length) : cases;
  const restricted = role === "Agent" || role === "Level-2 Manager";
  return <section className="command-panel full-queue"><header className="module-heading"><div><span className="module-kicker"><BriefcaseBusiness size={13} /> SHARED PORTFOLIO</span><h2>{activeNav === "Payments" ? "Payment intents & receipts" : activeNav === "Field activity" ? "Field worklist" : "Priority case queue"}</h2></div><span className="live-tag"><i />{rows.length} records</span></header>
    <div className="case-table-wrap"><table className="case-table"><thead><tr><th>Borrower / account</th><th>Due</th><th>DPD / EMIs</th><th>Risk</th><th>Channel / owner</th><th>Status</th><th /></tr></thead><tbody>
      {rows.map((item) => <tr key={item.id} onClick={() => onOpenCase(item)}><td><span className="table-avatar">{item.initials}</span><span><b>{item.name}</b><small>{item.id} · acct {restricted ? "••••••" : item.accountId}</small></span></td><td>₹{item.amount.toLocaleString("en-IN")}</td><td>{item.dpd}d · {item.emi} EMI</td><td><span className={`table-risk ${item.riskScore >= 75 ? "high" : item.riskScore >= 50 ? "medium" : "low"}`}>{item.riskScore}</span></td><td>{item.channel}<small>{item.agent}</small></td><td><span className="table-status">{item.status}</span></td><td><ArrowRight size={15} /></td></tr>)}
      {rows.length === 0 && <tr><td colSpan="7" className="no-rows">No records in this view yet. Ingest a sample overdue batch to start.</td></tr>}
    </tbody></table></div>
  </section>;
}

function MapMarkerIcon() {
  return <span className="nav-icon-symbol">⌖</span>;
}
function WalletIcon() {
  return <span className="nav-icon-symbol">₹</span>;
}
