import { Activity, ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";

export default function AgentTracePanel({ trace }) {
  return (
    <section className="command-panel trace-panel">
      <header className="module-heading trace-heading">
        <div><span className="module-kicker"><Activity size={13} /> LIVE AGENT REASONING</span><h2>Reasoning & audit trace</h2></div>
        <span className="audit-retention">APPEND-ONLY · LOCALLY PERSISTED</span>
      </header>
      <div className="trace-list">
        {trace.length === 0 && <div className="empty-trace">Run an agent cycle to see each tool call, guardrail and action recorded here.</div>}
        {trace.slice(0, 18).map((entry) => (
          <article className={`trace-row ${entry.level}`} key={entry.id}>
            <div className="trace-status">{entry.level === "blocked" ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}</div>
            <div className="trace-main">
              <div className="trace-meta"><strong>{entry.agent}</strong><time>{new Date(entry.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time></div>
              <div className="trace-tool">{entry.tool}{entry.caseId ? <span>CASE {entry.caseId}</span> : null}</div>
              <p><b>Reasoning</b> {entry.reasoning}</p>
              <p><b>Guardrail</b> {entry.guardrail}</p>
              <p><b>Action</b> {entry.action}</p>
              <div className="audit-id">IMMUTABLE AUDIT ID <code>{entry.id}</code></div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
