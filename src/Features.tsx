import { useState } from "react";

type Feature = { icon: string; title: string; description: string; status?: "Available" | "Optional"; href?: string };
const groups: { title: string; features: Feature[] }[] = [
  { title: "Smart autofill", features: [
    { icon: "⌕", title: "Scan supported fields", description: "Find visible text fields, dropdowns, radio buttons, and checkboxes using their labels and field details." },
    { icon: "↔", title: "Review every match", description: "Preview matches from your profile and saved answers. Low-confidence matches start unchecked; unknown fields stay unfilled." },
    { icon: "✓", title: "Fill with care", description: "Choose which values to fill. Existing values are skipped by default, and easyApply never submits an application." },
  ] },
  { title: "Your information, ready to reuse", features: [
    { icon: "▤", title: "Job profiles", description: "Keep separate profiles for different roles, with personal, education, experience, and preference details.", href: "profiles" },
    { icon: "✳", title: "Answer Library", description: "Search and organize reusable answers. Review suggestions, then edit, remove, or select an answer for a form.", href: "answers" },
    { icon: "⌁", title: "Learned answers", status: "Optional", description: "Choose whether easyApply prompts to save new answers or learns ordinary answers automatically. Review changed answers; matching uses similar verified question text.", href: "profiles" },
  ] },
  { title: "Stay organized and in control", features: [
    { icon: "▦", title: "Application tracker", description: "Review application records, update statuses, and manage follow-up dates. Detected submissions still need your confirmation.", href: "tracker" },
    { icon: "⇧", title: "Backup & restore", description: "Export selected data to JSON. Validate and preview changes before merging or replacing supported categories.", href: "backup" },
    { icon: "◇", title: "Privacy by design", description: "Profiles and tracker records stay in your Chrome profile. Only PAN and Aadhaar in the dedicated identity vault are encrypted.", href: "privacy" },
  ] },
];

function openSettings(tab: string) {
  if (tab === "privacy") {
    void chrome.tabs.create({ url: chrome.runtime.getURL("privacy.html") });
    return;
  }
  void chrome.tabs.create({ url: chrome.runtime.getURL(`settings.html?tab=${tab}`) });
}

export function Features() {
  const [expanded, setExpanded] = useState(false);
  return <section className="features" id="features" aria-labelledby="features-title">
    <header className="features-hero">
      <div className="features-hero-copy">
        <span className="features-kicker"><span aria-hidden="true">✦</span> YOUR JOB SEARCH, SIMPLIFIED</span>
        <h2 id="features-title">Your Job Search.<br /><span>Simplified.</span></h2>
        <p>Reuse your application details, review supported form fields, and stay in control at every step.</p>
        <div className="features-actions">
          <button type="button" className="features-primary" onClick={() => window.dispatchEvent(new CustomEvent("easyapply:open-tour"))}>Take the Quick Tour <span aria-hidden="true">→</span></button>
          <a className="features-secondary" href="#feature-groups">Explore features</a>
        </div>
      </div>
      <div className="features-visual" aria-hidden="true"><div className="features-orbit orbit-one"/><div className="features-orbit orbit-two"/><div className="features-product-mark">e<span>A</span></div><div className="features-float-card"><span>Application review</span><strong><i/> Ready when you are</strong></div></div>
    </header>
    <div className="features-list-heading" id="feature-groups">
      <div><span className="features-kicker">MADE FOR YOUR WORKFLOW</span><h3>Everything you need to apply with confidence</h3></div>
      <button type="button" className="features-toggle" aria-expanded={expanded} aria-controls="features-grid" onClick={() => setExpanded(value => !value)}>{expanded ? "Show less" : "Explore features"} <span aria-hidden="true">{expanded ? "−" : "+"}</span></button>
    </div>
    {expanded && <div id="features-grid" className="features-groups">{groups.map(group => <section className="feature-group" key={group.title}><h4>{group.title}</h4><div className="feature-grid">{group.features.map(feature => <article className="feature-card" key={feature.title}><div className="feature-card-top"><span className="feature-icon" aria-hidden="true">{feature.icon}</span><span className="feature-status">{feature.status ?? "Available"}</span></div><h5>{feature.title}</h5><p>{feature.description}</p>{feature.href && <button type="button" className="feature-link" onClick={() => openSettings(feature.href!)}>Learn more <span aria-hidden="true">↗</span></button>}</article>)}</div></section>)}</div>}
    <p className="features-trust-note"><span aria-hidden="true">ⓘ</span> You review what gets filled and submit applications yourself. Optional AI answer generation sends selected career context to Groq only when you enable it and request generation.</p>
  </section>;
}
