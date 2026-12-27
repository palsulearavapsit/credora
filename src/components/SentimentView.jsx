import { HeartPulse, MapPinned, TrendingUp } from "lucide-react";

const moods = ["Positive", "Neutral", "Negative", "Distressed"];

function aggregate(cases, key) {
  const groups = new Map();
  cases.forEach((item) => {
    const name = item[key] || "Unspecified";
    const group = groups.get(name) || { name, total: 0, counts: Object.fromEntries(moods.map((mood) => [mood, 0])), riskTotal: 0 };
    group.total += 1;
    group.counts[item.sentiment || "Neutral"] = (group.counts[item.sentiment || "Neutral"] || 0) + 1;
    group.riskTotal += item.riskScore || 0;
    groups.set(name, group);
  });
  return [...groups.values()].map((group) => ({ ...group, avgRisk: Math.round(group.riskTotal / group.total) })).sort((a, b) => b.total - a.total);
}

function MoodBar({ group }) {
  return (
    <div className="mood-bar" aria-label={`${group.name} repayment mood`}>
      {moods.map((mood) => <i key={mood} className={mood.toLowerCase()} style={{ width: `${group.total ? (group.counts[mood] / group.total) * 100 : 0}%` }} title={`${mood}: ${group.counts[mood] || 0}`} />)}
    </div>
  );
}

export default function SentimentView({ cases }) {
  const states = aggregate(cases, "state");
  const cities = aggregate(cases, "city");
  const total = cases.length || 1;
  const counts = Object.fromEntries(moods.map((mood) => [mood, cases.filter((item) => (item.sentiment || "Neutral") === mood).length]));
  return (
    <section className="command-panel sentiment-panel">
      <header className="module-heading">
        <div><span className="module-kicker"><HeartPulse size={13} /> BORROWER SIGNALS</span><h2>City & state sentiment</h2></div>
        <span className="live-tag"><i /> Live aggregation</span>
      </header>
      <div className="sentiment-overview">
        <div><span>Portfolio mood</span><strong>{Math.round(((counts.Positive + counts.Neutral) / total) * 100)}%</strong><small>positive or neutral</small></div>
        <div className="sentiment-counts">{moods.map((mood) => <span key={mood} className={`mood-pill ${mood.toLowerCase()}`}>{mood}<b>{counts[mood]}</b></span>)}</div>
      </div>
      <div className="geo-columns">
        <GeoList title="By state" icon={MapPinned} rows={states} />
        <GeoList title="By city" icon={TrendingUp} rows={cities} />
      </div>
      <div className="mood-legend">{moods.map((mood) => <span key={mood}><i className={mood.toLowerCase()} />{mood}</span>)}</div>
    </section>
  );
}

function GeoList({ title, icon: Icon, rows }) {
  return (
    <div className="geo-list">
      <h3><Icon size={15} />{title}</h3>
      {rows.slice(0, 5).map((group) => (
        <div className="geo-row" key={group.name}>
          <div className="geo-title"><strong>{group.name}</strong><span>{group.total} cases · risk {group.avgRisk}</span></div>
          <MoodBar group={group} />
        </div>
      ))}
      {rows.length === 0 && <p className="empty-geo">Ingest cases to see regional sentiment.</p>}
    </div>
  );
}
