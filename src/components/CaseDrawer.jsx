import { useMemo, useState } from "react";
import { ArrowDownToLine, ArrowLeft, CalendarClock, CheckCircle2, Clock3, FileText, HeartPulse, MapPin, MessageCircle, Mic, Phone, Radio, ReceiptText, Send, ShieldCheck, WalletCards } from "lucide-react";
import { inferBorrowerNote } from "../agents/orchestrator";

const languages = { English: "en-IN", Hindi: "hi-IN", Marathi: "mr-IN" };

export default function CaseDrawer({ item, role, defaultThreshold, offline, busy, onClose, onAction }) {
  const [note, setNote] = useState("");
  const [noteLanguage, setNoteLanguage] = useState(["English", "Hindi", "Marathi"].includes(item.language) ? item.language : "English");
  const [nudgeChannel, setNudgeChannel] = useState("WhatsApp");
  const [recording, setRecording] = useState(false);
  const restricted = role === "Agent" || role === "Level-2 Manager";
  const maskedPhone = `••••••${String(item.phone || "").slice(-4) || "••••"}`;
  const maskedAccount = `••••••${String(item.accountId).slice(-5)}`;
  const factors = useMemo(() => item.riskFactors?.length ? item.riskFactors : [], [item.riskFactors]);
  const pendingPayment = (item.payments || []).find((payment) => payment.status === "Pending Gateway Confirmation");

  const startSpeech = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      onAction("notice", item.id, { message: "Speech-to-text is not available in this browser. Type the borrower's exact words instead." });
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = languages[noteLanguage] || "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    setRecording(true);
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0].transcript).join("");
      setNote(transcript);
    };
    recognition.onerror = () => setRecording(false);
    recognition.onend = () => setRecording(false);
    recognition.start();
  };

  const saveNote = () => {
    if (!note.trim()) return;
    onAction("note", item.id, { text: note.trim(), language: noteLanguage, analysis: inferBorrowerNote(note) });
    setNote("");
  };

  return (
    <div className="drawer-scrim" role="presentation" onClick={onClose}>
      <aside className="case-drawer upgraded-drawer" role="dialog" aria-modal="true" aria-label={`Case details: ${item.name}`} onClick={(event) => event.stopPropagation()}>
        <header className="drawer-header">
          <button className="icon-button" onClick={onClose} aria-label="Close case"><ArrowLeft size={18} /></button>
          <div><span>SHARED CASE RECORD</span><strong>{item.status}</strong></div>
          <span className="risk-score-compact">{item.riskScore}</span>
        </header>
        <div className="drawer-body">
          <div className="case-person">
            <div className="large-avatar">{item.initials}</div>
            <div><h2>{item.name}</h2><p>{maskedPhone} <span>·</span> {restricted ? maskedAccount : item.accountId}</p></div>
            <span className={`status-chip ${item.defaulted ? "rose" : "mint"}`}>{item.defaulted ? "DEFAULT" : "ACTIVE"}</span>
          </div>
          <div className="borrower-sentiment"><HeartPulse size={13} /> Individual repayment mood <b className={String(item.sentiment || "Neutral").toLowerCase()}>{item.sentiment || "Neutral"}</b></div>
          <div className="case-summary">
            <div><span>Amount due</span><strong>₹{Number(item.amount).toLocaleString("en-IN")}</strong></div>
            <div><span>DPD</span><strong>{item.dpd} days</strong></div>
            <div><span>Missed EMIs</span><strong>{item.emi}</strong></div>
          </div>
          <section className="drawer-block">
            <div className="drawer-block-title"><h3>Explainable risk</h3><span>{item.riskScore}/100</span></div>
            {(factors.length ? factors : [{ label: "Awaiting scoring cycle", points: 0 }]).map((factor) => <div className="factor-row" key={factor.label}><div><span>{factor.label}</span><b>+{factor.points}</b></div><i><em style={{ width: `${Math.min(100, factor.points * 3.3)}%` }} /></i></div>)}
          </section>
          <div className="route-card"><div className="route-icon"><MapPin size={18} /></div><div><span>ROUTED NEXT ACTION</span><strong>{item.nextAction || item.channel}</strong><small>{item.agent === "Digital" ? "Digital self-cure" : `${item.agent} · PIN ${item.pincode}`}</small></div><button onClick={() => onAction("reassign", item.id)} disabled={!["Level-1 Manager", "Level-2 Manager", "Executive"].includes(role)}>Reassign</button></div>
          {item.brokenPtps > 0 && <div className="alert-ribbon"><Clock3 size={15} /><span><strong>{item.brokenPtps} broken promise(s)</strong> · escalated to manager queue</span></div>}
          {item.disputes?.length > 0 && <div className="alert-ribbon rose-alert"><FileText size={15} /><span>Dispute option open · {item.disputes[0].reason}</span></div>}

          <section className="drawer-block note-block">
            <div className="drawer-block-title"><div><span className="module-kicker">BORROWER VOICE</span><h3>Capture actual statement</h3></div><select value={noteLanguage} onChange={(event) => setNoteLanguage(event.target.value)} aria-label="Note language"><option>English</option><option>Hindi</option><option>Marathi</option></select></div>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} placeholder="Record the borrower's words, circumstances or promised date..." />
            <div className="note-controls"><button className={recording ? "recording-button" : "outline-button"} onClick={startSpeech}><Mic size={14} />{recording ? "Listening..." : "Voice to text"}</button><button className="solid-small" onClick={saveNote} disabled={!note.trim() || busy}><FileText size={14} />Save timestamped note</button></div>
            {item.notes?.slice(-2).reverse().map((entry) => <div className="saved-note" key={entry.id}><p>“{entry.text}”</p><div><span>{entry.reason} · {entry.sentiment} sentiment</span><time>{new Date(entry.at).toLocaleString()}</time></div></div>)}
          </section>

          <section className="drawer-block">
            <div className="drawer-block-title"><h3>Field check-in</h3><span>{(item.visits || []).length} verified visit(s)</span></div>
            <button className="wide-action" disabled={busy} onClick={() => onAction("visit", item.id)}><MapPin size={16} />Check in with GPS <span>{offline ? "Queue offline" : "Timestamp + location"}</span></button>
            {item.visits?.slice(-2).reverse().map((visit) => <div className="mini-event" key={visit.id}><MapPin size={14} /><span>{visit.location} · {visit.coordinates}</span><time>{new Date(visit.at).toLocaleString()}</time></div>)}
          </section>

          <section className="drawer-block">
            <div className="drawer-block-title"><h3>Promise to pay</h3><span>{item.ptps?.length || 0} tracked</span></div>
            <div className="ptp-row"><CalendarClock size={17} /><span>{item.ptps?.length ? `${item.ptps[item.ptps.length - 1].dueDate} · ${item.ptps[item.ptps.length - 1].status}` : "No active promise recorded"}</span><button onClick={() => onAction("ptp", item.id, { dueDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10) })}>+ PTP</button></div>
            <button className="text-action" onClick={() => onAction("broken-ptp", item.id)}><Clock3 size={14} /> Simulate broken PTP → escalate</button>
          </section>

          <section className="drawer-block payment-block">
            <div className="drawer-block-title"><h3>Payment collection</h3><span className={`payment-status ${pendingPayment ? "amber" : item.status === "Paid" ? "mint" : ""}`}>{pendingPayment ? "Pending gateway" : item.status === "Paid" ? "Confirmed" : "Not paid"}</span></div>
            {item.status === "Paid" ? <div className="receipt"><ReceiptText size={19} /><div><strong>Digital receipt issued</strong><span>{item.payments?.find((payment) => payment.status === "Confirmed")?.gatewayRef}</span></div><CheckCircle2 size={18} /></div> : pendingPayment ? <><div className="receipt pending"><WalletCards size={18} /><div><strong>Awaiting gateway confirmation</strong><span>Case remains open until verified callback.</span></div></div><button className="solid-small full" disabled={busy} onClick={() => onAction("webhook", item.id, { paymentId: pendingPayment.id })}><Radio size={14} />Simulate Gateway Webhook Confirm</button></> : <div className="payment-actions"><button className="outline-button" disabled={busy} onClick={() => onAction("payment", item.id, { method: "On-spot capture" })}><WalletCards size={14} />Capture on spot</button><button className="solid-small" disabled={busy} onClick={() => onAction("payment", item.id, { method: "Secure link" })}><Send size={14} />Create payment link</button></div>}
          </section>
          <section className="drawer-block">
            <div className="drawer-block-title"><h3>Contact the borrower</h3><div className="contact-actions"><select aria-label="Reminder channel" value={nudgeChannel} onChange={(event) => setNudgeChannel(event.target.value)}><option>WhatsApp</option><option>SMS</option><option>Email</option></select><button className="outline-button" disabled={busy} onClick={() => onAction("call", item.id)}><Phone size={13} />Call</button><button className="solid-small" disabled={busy} onClick={() => onAction("nudge", item.id, { channel: nudgeChannel, language: noteLanguage })}><MessageCircle size={13} />Send nudge</button></div></div>
            {(item.calls || []).slice(-2).reverse().map((call) => <div className="mini-event" key={call.id}><Phone size={14} /><span>{call.outcome}</span><time>{new Date(call.at).toLocaleString()}</time></div>)}
            {(item.nudges || []).slice(-3).reverse().map((nudge) => <div className="mini-event" key={nudge.id || nudge.at}><MessageCircle size={14} /><span>{nudge.channel} · {nudge.copy}</span><time>{new Date(nudge.at).toLocaleString()}</time></div>)}
          </section>
          <p className="drawer-disclaimer"><ShieldCheck size={13} /> Status is shared across roles; only gateway-confirmed payments close a case.</p>
        </div>
        <footer className="drawer-footer"><span><ArrowDownToLine size={14} /> {offline ? "Changes queued locally" : "Connected · shared case record"}</span><button className="icon-button" onClick={onClose} aria-label="Close details"><ArrowLeft size={17} /></button></footer>
      </aside>
    </div>
  );
}
