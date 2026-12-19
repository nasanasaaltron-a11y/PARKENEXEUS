const features = [
  { number: "01", title: "Discover hidden capacity", text: "Explore lesser-known parking options around your destination, not just the obvious lots." },
  { number: "02", title: "Know before you go", text: "See access notes, vehicle fit, pricing information and when availability was last confirmed." },
  { number: "03", title: "Built on trust", text: "Facilities are intended to be verified before they are presented as authorized parking." },
];

const steps = [
  { title: "Search your destination", text: "Start with an area, landmark or street in Nagpur." },
  { title: "Compare verified options", text: "Review access, rules and availability freshness before choosing." },
  { title: "Arrive with confidence", text: "Follow directions to the facility entrance, not a random point on the map." },
];

export default function Home() {
  return (
    <main>
      <div className="announcement"><span className="pulse" /> EARLY ACCESS CONCEPT <span className="announcement-divider">/</span> NAGPUR, INDIA</div>
      <header className="nav wrap">
        <a className="brand" href="#" aria-label="PARKENEXEUS home"><span className="brand-mark">P</span><span>PARKEN<span className="brand-light">EXEUS</span></span></a>
        <nav><a href="#how-it-works">How it works</a><a href="#for-cities">For cities</a><a className="nav-cta" href="mailto:hello@parkenexeus.in">Get in touch <span>↗</span></a></nav>
      </header>

      <section className="hero wrap">
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-line" /> SMARTER CITY. EASIER PARKING.</div>
          <h1>Find the parking<br />others <em>miss.</em></h1>
          <p className="hero-text">The best parking spot might be one turn away. Discover the hidden, verified parking capacity that keeps your city moving.</p>
          <div className="hero-actions"><a className="button button-primary" href="#how-it-works">Explore the idea <span>↗</span></a><a className="text-link" href="#for-cities">Built for smarter cities <span>↓</span></a></div>
          <div className="hero-proof"><div className="proof-icon">⌖</div><div><strong>Starting with Nagpur</strong><span>Designed around real city streets and local parking needs.</span></div></div>
        </div>

        <div className="map-card" aria-label="Illustrative map showing a parking discovery concept">
          <div className="map-top"><div><span className="live-dot" /> DISCOVERY PREVIEW</div><span className="map-label">NAGPUR / MH</span></div>
          <div className="map-art">
            <div className="map-grid"></div><div className="road road-a"></div><div className="road road-b"></div><div className="road road-c"></div><div className="road road-d"></div>
            <div className="block block-a"></div><div className="block block-b"></div><div className="block block-c"></div><div className="block block-d"></div><div className="block block-e"></div>
            <div className="map-label-small label-one">CIVIL LINES</div><div className="map-label-small label-two">SITABULDI</div><div className="map-label-small label-three">MAIN ROAD</div>
            <div className="pin pin-one"><span>⌖</span></div><div className="pin pin-two"><span>⌖</span></div><div className="pin pin-three"><span>⌖</span></div>
            <div className="map-center"><div className="center-ring"></div><div className="center-dot"></div></div>
            <div className="map-scale">ILLUSTRATIVE MAP · NOT LIVE DATA</div>
          </div>
          <div className="map-bottom"><div className="map-legend"><span className="legend-dot verified"></span> Verification-first discovery</div><div className="map-coord">21.1458° N&nbsp; 79.0882° E</div></div>
        </div>
        <div className="hero-index">01 <span>/</span> 04</div>
      </section>

      <section className="ticker"><div className="ticker-track"><span>LESS SEARCHING</span><b>✳</b><span>MORE DISCOVERING</span><b>✳</b><span>BETTER ARRIVALS</span><b>✳</b><span>LESS SEARCHING</span><b>✳</b><span>MORE DISCOVERING</span><b>✳</b></div></section>

      <section className="section wrap" id="how-it-works">
        <div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> THE PARKING PROBLEM, REIMAGINED</div><h2>A smarter way to<br /><em>find your space.</em></h2></div><p>Parking discovery should be more than pins on a map. It should help people find spaces they can actually use, with information they can trust.</p></div>
        <div className="feature-grid">{features.map((item) => <article className="feature" key={item.number}><span className="feature-number">{item.number}</span><div className="feature-arrow">↗</div><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
      </section>

      <section className="process" id="for-cities"><div className="wrap process-inner"><div className="process-intro"><div className="eyebrow"><span className="eyebrow-line" /> FROM SEARCH TO ARRIVAL</div><h2>Make every<br />turn <em>count.</em></h2><p>A city-first approach to a problem every driver knows.</p></div><div className="steps">{steps.map((step, index) => <article className="step" key={step.title}><span className="step-number">0{index + 1}</span><div><h3>{step.title}</h3><p>{step.text}</p></div><span className="step-arrow">↗</span></article>)}</div></div></section>

      <section className="closing wrap"><div><div className="eyebrow"><span className="eyebrow-line" /> THE ROAD AHEAD</div><h2>Less circling.<br /><em>More city.</em></h2></div><div className="closing-side"><p>We are building a more thoughtful way to discover authorized parking, beginning with the streets of Nagpur.</p><a className="button button-dark" href="mailto:hello@parkenexeus.in">Start a conversation <span>↗</span></a></div></section>

      <footer className="footer"><div className="wrap footer-inner"><a className="brand footer-brand" href="#"><span className="brand-mark">P</span><span>PARKEN<span className="brand-light">EXEUS</span></span></a><span>© 2026 PARKENEXEUS. BUILT FOR BETTER ARRIVALS.</span><span className="footer-note">A discovery concept · Nagpur, India</span></div></footer>
      <div className="prototype-note">EARLY CONCEPT PREVIEW · Availability and map visuals are illustrative. No live parking inventory or booking is connected yet.</div>
    </main>
  );
}
