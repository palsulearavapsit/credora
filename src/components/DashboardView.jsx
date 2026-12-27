import { Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, IndianRupee, Layers3, MapPin, Target, Users } from "lucide-react";
import SentimentView from "./SentimentView";

const money = (value) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

export default function DashboardView({ cases, onOpenCase, role }) {
  const active = cases.filter((item) => item.status !== "Paid");
  const confirmed = cases.flatMap((item) => item.payments || []).filter((payment) => payment.status === "Confirmed");
  const recovered = confirmed.reduce((sum, payment) => sum + payment.amount, 0);
  const due = active.reduce((sum, item) => sum + item.amount, 0);
  const collectionRate = due + recovered ? Math.round((recovered / (due + recovered)) * 100) : 0;
  const digital = cases.filter((item) => item.channel === "Digital Self-Cure");
  const paidDigital = digital.filter((item) => item.status === "Paid").length;
  const digitalRate = digital.length ? Math.round((paidDigital / digital.length) * 100) : 0;
  const broken = cases.filter((item) => (item.brokenPtps || 0) > 0);
  const fieldCases = cases.filter((item) => item.status !== "Paid" && (item.visits?.length || item.channel === "Field Visit"));
  const agents = [...new Set(cases.filter((item) => item.agent && item.agent !== "Digital").map((item) => item.agent))].map((name) => {
    const assigned = cases.filter((item) => item.agent === name);
    const wins = assigned.filter((item) => item.status === "Paid").length;
    const visits = assigned.reduce((count, item) => count + (item.visits?.length || 0), 0);
    const points = wins * 100 + visits * 15 + assigned.reduce((count, item) => count + (item.ptps || []).filter((ptp) => ptp.status === "Kept").length * 25, 0);
    return { name, assigned: assigned.length, wins, points };
  }).sort((a, b) => b.points - a.points);
  const ageing = [
    { label: "1–30 days", count: active.filter((item) => item.dpd <= 30).length, tone: "mint" },
    { label: "31–60 days", count: active.filter((item) => item.dpd > 30 && item.dpd <= 60).length, tone: "amber" },
    { label: "60+ days", count: active.filter((item) => item.dpd > 60).length, tone: "rose" },
  ];

  return (
    <div className="dashboard-view">
      <section className="kpi-grid">
        <Kpi label="Gateway-confirmed recovery" value={money(recovered)} detail={`${confirmed.length} confirmed receipts`} icon={IndianRupee} tone="mint" />
        <Kpi label="Collection rate" value={`${collectionRate}%`} detail="Confirmed amount / total dues" icon={Target} tone="blue" trend />
        <Kpi label="Open cases" value={active.length.toLocaleString("en-IN")} detail={`${money(due)} remaining dues`} icon={Layers3} tone="amber" />
        <Kpi label="Broken promises" value={broken.length} detail="Escalation queue" icon={AlertTriangle} tone="rose" />
      </section>
      <div className="dashboard-columns">
        <section className="command-panel portfolio-panel">
          <header className="module-heading">
            <div><span className="module-kicker"><Activity size={13} /> PORTFOLIO HEALTH</span><h2>Ageing & channel outcomes</h2></div>
            <span className="live-tag"><i /> Live</span>
          </header>
          <div className="ageing-list">{ageing.map((bucket) => <div className="ageing-row" key={bucket.label}><span>{bucket.label}</span><div className="ageing-track"><i className={bucket.tone} style={{ width: `${cases.length ? Math.max(4, bucket.count / cases.length * 100) : 0}%` }} /></div><b>{bucket.count}</b></div>)}</div>
          <div className="outcome-grid">
            <div><span>Digital self-cure rate</span><strong>{digitalRate}%</strong><small>{paidDigital} verified closures</small></div>
            <div><span>Cost / recovery</span><strong>—</strong><small>No cost entries recorded</small></div>
            <div><span>Live field activity</span><strong>{fieldCases.length}</strong><small>Field-routed or checked in</small></div>
          </div>
        </section>
        <section className="command-panel leaderboard-panel">
          <header className="module-heading">
            <div><span className="module-kicker"><Users size={13} /> REAL PERFORMANCE</span><h2>Agent leaderboard</h2></div>
            <span className="computed-tag">From case events</span>
          </header>
          <div className="leaderboard-list">
            {agents.map((agent, index) => <div className="leader-row" key={agent.name}><span className="leader-rank">{String(index + 1).padStart(2, "0")}</span><span className="leader-avatar">{agent.name.split(" ").map((part) => part[0]).join("")}</span><div className="leader-person"><strong>{agent.name}</strong><span>{agent.assigned} assigned · {agent.wins} verified recoveries</span></div><b>{agent.points}<small> pts</small></b></div>)}
            {agents.length === 0 && <div className="empty-trace">No field agent performance to rank yet.</div>}
          </div>
        </section>
      </div>
      <SentimentView cases={cases} />
      <section className="command-panel queue-panel">
        <header className="module-heading"><div><span className="module-kicker"><MapPin size={13} /> ATTENTION QUEUE</span><h2>Cases requiring a decision</h2></div><span className="live-tag"><i /> {broken.length} escalated</span></header>
        <div className="decision-list">
          {cases.filter((item) => item.status !== "Paid" && (item.status === "Escalated" || item.defaulted || item.status === "Pending Gateway Confirmation")).slice(0, 5).map((item) => <button key={item.id} className="decision-row" onClick={() => onOpenCase(item)}><span className={`decision-dot ${item.status === "Escalated" ? "rose" : item.status === "Pending Gateway Confirmation" ? "amber" : "blue"}`} /><span><strong>{item.name}</strong><small>{item.id} · {item.dpd} DPD · {item.status}</small></span><b>{item.riskScore} risk</b><ArrowDownRight size={16} /></button>)}
          {!cases.some((item) => item.status !== "Paid" && (item.status === "Escalated" || item.defaulted || item.status === "Pending Gateway Confirmation")) && <p className="empty-geo">No cases currently require escalation.</p>}
        </div>
      </section>
      <p className="dashboard-footnote"><MapPin size={13} /> {role} view · Masking and controls apply to this shared portfolio record.</p>
    </div>
  );
}

function Kpi({ label, value, detail, icon: Icon, tone, trend }) {
  return <article className="kpi-card"><div className={`kpi-icon ${tone}`}><Icon size={17} /></div><div className="kpi-label">{label}{trend && <ArrowUpRight size={14} />}</div><strong>{value}</strong><span>{detail}</span></article>;
}
