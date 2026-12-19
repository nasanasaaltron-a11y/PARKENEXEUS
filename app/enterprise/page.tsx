import Link from "next/link";
import styles from "./enterprise.module.css";

const partnerTypes = [
  { title: "Parking operators", description: "Publish facilities only after operator authority, operating conditions, source rights and verification evidence are recorded." },
  { title: "Municipal and planning teams", description: "Review parking supply gaps, road context, land-use constraints and evidence-backed planning studies." },
  { title: "Institutions and campuses", description: "Coordinate visitor, staff and shared parking information with clear access rules and accountable data owners." },
];

const workflow = [
  ["01", "Partner introduction", "Define the organisation, geography, intended use and accountable data owner."],
  ["02", "Source and permission review", "Confirm data-use rights, operator authority, land ownership, zoning and operating permissions separately."],
  ["03", "Evidence and verification", "Record coordinates, source, observation date, supporting evidence and field verification status."],
  ["04", "Controlled publication", "Only eligible, reviewed records can appear in public discovery. Restricted records remain private."],
];

export default function EnterprisePage() {
  return (
    <main className={styles.page} id="main-content" tabIndex={-1}>
      <header className={styles.header}>
        <Link className={styles.brand} href="/"><span className={styles.mark}>P</span>PARKEN<span>EXEUS</span></Link>
        <nav aria-label="Enterprise navigation"><Link href="/">Discover</Link><Link href="/intelligence">Intelligence</Link><a href="#partners">For partners</a></nav>
        <a className={styles.headerCta} href="mailto:hello@parkenexeus.in?subject=PARKENEXEUS%20partnership%20enquiry">Contact the team ↗</a>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.eyebrow}><span/> PARKENEXEUS ENTERPRISE</div>
          <h1>Better parking decisions start with <em>trusted data.</em></h1>
          <p>Bring parking operators, institutions and city stakeholders onto one evidence-led urban mobility workspace.</p>
          <div className={styles.heroActions}><a className={styles.primary} href="mailto:hello@parkenexeus.in?subject=PARKENEXEUS%20partnership%20enquiry">Discuss a partnership ↗</a><Link className={styles.secondary} href="/intelligence">Explore Intelligence</Link></div>
          <div className={styles.heroFootnote}>EARLY PARTNER PROGRAMME · NAGPUR, MAHARASHTRA</div>
        </div>
        <div className={styles.heroPanel}>
          <div className={styles.panelTop}><span>DATA TRUST FRAMEWORK</span><i>● PREVIEW</i></div>
          <div className={styles.framework}>
            <div><b>01</b><span><strong>Source rights</strong><small>Can this data be used and republished?</small></span></div>
            <div><b>02</b><span><strong>Operator authority</strong><small>Who is authorised to operate this facility?</small></span></div>
            <div><b>03</b><span><strong>Land and zoning</strong><small>Are ownership and land-use permissions known?</small></span></div>
            <div><b>04</b><span><strong>Verified conditions</strong><small>Is the information current and evidenced?</small></span></div>
          </div>
          <p className={styles.panelNote}>These checks are independent. Passing one does not imply the others.</p>
        </div>
      </section>

      <section className={styles.section} id="partners">
        <div className={styles.sectionIntro}><div className={styles.eyebrow}>WHO WE WORK WITH</div><h2>One city. Different data owners.</h2><p>Each partner contributes information under an explicit agreement and retains clarity over what may be shared.</p></div>
        <div className={styles.partnerGrid}>{partnerTypes.map((partner) => <article key={partner.title}><span>↗</span><h3>{partner.title}</h3><p>{partner.description}</p></article>)}</div>
      </section>

      <section className={styles.process}>
        <div className={styles.sectionIntro}><div className={styles.eyebrow}>A CONTROLLED ONBOARDING FLOW</div><h2>From introduction to trusted publication.</h2><p>No automatic publishing, unverified availability or inferred land permissions.</p></div>
        <div className={styles.steps}>{workflow.map(([number,title,description])=><article key={number}><b>{number}</b><div><h3>{title}</h3><p>{description}</p></div></article>)}</div>
      </section>

      <section className={styles.cta}>
        <div><div className={styles.eyebrow}>BUILD WITH US</div><h2>Have authorised data or a real parking challenge?</h2><p>Start with a short conversation about your organisation, the geography and the information you can lawfully share.</p></div>
        <a href="mailto:hello@parkenexeus.in?subject=PARKENEXEUS%20partner%20introduction">hello@parkenexeus.in ↗</a>
      </section>

      <footer className={styles.footer}><Link className={styles.brand} href="/"><span className={styles.mark}>P</span>PARKEN<span>EXEUS</span></Link><span>Evidence first. Decisions with context.</span><span>© 2026 PARKENEXEUS</span></footer>
    </main>
  );
}
