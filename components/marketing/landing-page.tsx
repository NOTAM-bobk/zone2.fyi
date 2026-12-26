import Link from "next/link";
import { Inter, JetBrains_Mono, Source_Serif_4 } from "next/font/google";
import "./landing-zone2.css";

/* Fonts are self-hosted by next/font, so the app's CSP needs no Google Fonts
   origins. The font variables are applied on the .lp wrapper only. */
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--z2-font-sans",
  display: "swap",
});
const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--z2-font-serif",
  display: "swap",
});
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--z2-font-mono",
  display: "swap",
});

const NAV_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#compare", label: "Compare" },
  { href: "#ai", label: "AI Coach" },
  { href: "#faq", label: "FAQ" },
] as const;

const MORE_FEATURES = [
  {
    title: "Training calendar",
    text: "Week, month and agenda views with drag-and-drop rescheduling, notes, races and weekly totals.",
  },
  {
    title: "Workout builder & library",
    text: "Build structured sessions with repeats, save them for reuse, export ZWO and send them to intervals.icu or Garmin Connect.",
  },
  {
    title: "Adaptive tips",
    text: "Reads your last four weeks of training and recovery, then says what to keep and what to change.",
  },
  {
    title: "Athlete Brain",
    text: "A canvas of notes collected from activities, learned by the AI and added by you, so context stays with your data.",
  },
  {
    title: "Messages and groups",
    text: "Zone2 Group chat, your intervals.icu chats and direct messages with your coach in one place.",
  },
  {
    title: "Automation",
    text: "Rules that rename activities, write descriptions, add hashtags and assign shoes or gear.",
  },
  {
    title: "Coach mode",
    text: "Add athletes, plan their training on one calendar, share a workout library and message them directly.",
  },
  {
    title: "Activity files",
    text: "Upload FIT, TCX, GPX or ZIP files, or add a manual session. Second-by-second charts load only when you open a file.",
  },
  {
    title: "Tools and zones",
    text: "FTP, LTHR, heart-rate and pace zones for each sport, plus race predictions and time in zones.",
  },
  {
    title: "Privacy by design",
    text: "Keys stay on the server, encrypted with AES-256-GCM. No ads and no data brokers.",
  },
] as const;

const COMPARE_ROWS = [
  {
    label: "Fitness, fatigue and form",
    zone2: "Included, with adaptive tips",
    other: "Included",
  },
  {
    label: "Training calendar",
    zone2: "Week, month and agenda views",
    other: "Included",
  },
  {
    label: "Race plans",
    zone2: "5K to half Ironman, plus one-year plans",
    other: "Included; some plan tools need Supporter",
  },
  {
    label: "Workout builder and library",
    zone2: "Included; ZWO, intervals.icu steps, Garmin Connect",
    other: "Included",
  },
  {
    label: "Activity analysis",
    zone2: "Stream charts, maps, splits, zones, intervals, weather",
    other: "Deep charts, auto intervals, power curves",
  },
  {
    label: "Recovery and wellness",
    zone2: "Garmin sleep, HRV, resting HR, body battery, readiness",
    other: "Wellness fields from connected sources",
  },
  {
    label: "AI coach",
    zone2: "Built in; your own key or a server key",
    other: "Supporter plan; MCP connector",
  },
  {
    label: "Automation",
    zone2: "Strava rules and planned-workout checks",
    other: "Not a core focus",
  },
  {
    label: "Coach mode",
    zone2: "Today view, athletes, shared library, messages",
    other: "Included; coaching and compliance tools",
  },
  {
    label: "Privacy",
    zone2: "Encrypted session keys; no ads, no data brokers",
    other: "Private by default",
  },
  {
    label: "Price",
    zone2: "Free to use",
    other: "Free; optional Supporter plan about $4/mo",
  },
  {
    label: "Interface",
    zone2: "One clean, data-heavy training week",
    other: "Deep, spread across many pages",
  },
  {
    label: "Getting started",
    zone2: "Guided setup in about 3 minutes",
    other: "Power-user setup",
  },
] as const;

const FAQS = [
  {
    q: "What is zone2.fyi?",
    a: "zone2.fyi is a clean, data-heavy training dashboard for runners, riders and triathletes. It brings your calendar, activities, fitness, recovery and optional AI help into one private home for your training week.",
  },
  {
    q: "Is zone2.fyi an alternative to intervals.icu?",
    a: "Yes. zone2.fyi gives you the features you rely on in intervals.icu — fitness, fatigue and form, activity analysis, calendar planning, a workout builder and chat — in a cleaner, more data-heavy workspace that is easy to use. Connect your intervals.icu account to bring your data with you, or use Garmin Connect directly.",
  },
  {
    q: "Does zone2.fyi have the same features as intervals.icu?",
    a: "It covers the daily work: a training calendar, race plans, a workout builder and library, activity charts, intervals, zones, splits and best efforts, fitness, fatigue and form, wellness and recovery, messages and Coach mode. For highly custom charts and power-curve research, many athletes keep intervals.icu alongside zone2.fyi.",
  },
  {
    q: "Which devices and apps does zone2.fyi sync with?",
    a: "zone2.fyi connects to Garmin Connect for recovery and activities, intervals.icu for calendar, activities, fitness and chats, and Strava for automation rules. You can also upload FIT, TCX, GPX or ZIP files, or add a manual session.",
  },
  {
    q: "Is zone2.fyi free?",
    a: "Yes. zone2.fyi has no subscription fee today. AI features use a key you provide or a shared server key when one is configured. Coach mode is included; a Clubs add-on for coaches is planned at $4 a month.",
  },
  {
    q: "Can coaches use zone2.fyi?",
    a: "Yes. Switch to Coach mode to add athletes, plan their training on one calendar, share a workout library and message them directly. Each athlete accepts or declines your request in the app.",
  },
  {
    q: "Is my data private?",
    a: "No ads, no data brokers. Datasite counts page views without a visitor ID and respects Do Not Track, and Google Analytics runs through Google Tag Manager. Wearable and AI keys stay on the server, encrypted with AES-256-GCM, in an encrypted session cookie for each browser or saved in your account by default. Calendar preferences, Progress and notes stay on your device unless you sign in to a zone2 account with sync turned on.",
  },
  {
    q: "Can I use zone2.fyi without intervals.icu?",
    a: "Yes. Connect Garmin Connect for activities and recovery, and use the calendar, planning and tools directly. You only need intervals.icu if you want to sync with it or use the intervals.icu chat tab.",
  },
] as const;

const CTA_INCLUDES = [
  "Every analysis and planning feature",
  "Garmin Connect, intervals.icu and Strava sync",
  "AI Coach and Athlete Brain",
] as const;

function LogoMark({ size = 28 }: { size?: number }) {
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      className="logo-mark"
      src="/icons/brand-mark.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

function ArrowRight({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function Check({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 8.5l3.2 3.2L13 4.6" />
    </svg>
  );
}

function BetaTag() {
  return <span className="beta-tag">Beta</span>;
}

function AppShot({
  src,
  alt,
  width = 1440,
  height = 900,
  priority = false,
  className,
}: {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  priority?: boolean;
  className?: string;
}) {
  return (
    <figure className={`shot ${className ?? ""}`}>
      <div className="shot-bar" aria-hidden="true">
        <span className="shot-dots">
          <i />
          <i />
          <i />
        </span>
        <span className="shot-url">zone2.fyi</span>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        width={width}
        height={height}
        alt={alt}
        loading="eager"
        decoding="async"
        fetchPriority={priority ? "high" : undefined}
      />
    </figure>
  );
}

function PhoneShot({ src, alt, className }: { src: string; alt: string; className?: string }) {
  return (
    <figure className={`phone-shot ${className ?? ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} width={390} height={844} alt={alt} loading="eager" decoding="async" />
    </figure>
  );
}

export function LandingPage() {
  return (
    <div className={`lp ${inter.variable} ${sourceSerif.variable} ${jetbrains.variable}`}>
      <a className="skip-link" href="#features">
        Skip to content
      </a>

      <header className="nav-shell">
        <nav className="nav" aria-label="Main">
          <a className="brand" href="#top" aria-label="zone2.fyi, home">
            <LogoMark />
            <span>zone2.fyi</span>
          </a>

          <ul className="nav-links">
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href}>{l.label}</a>
              </li>
            ))}
          </ul>

          <div className="nav-right">
            <Link className="nav-login" href="/login">
              Log in
            </Link>
            <Link className="btn btn-primary btn-nav" href="/signup">
              <span>Sign up</span>
              <BetaTag />
            </Link>
          </div>
        </nav>
      </header>

      <main id="top">
        <section className="hero" aria-labelledby="hero-title">
          <div className="wrap">
            <h1 id="hero-title" className="hero-title rise">
              <span className="lead">Every metric you train on.</span>{" "}
              <span className="tail">In one clean, data&#8209;heavy week.</span>
            </h1>

            <p className="hero-sub rise" style={{ animationDelay: "0.12s" }}>
              zone2.fyi is the intervals.icu alternative for runners, riders and triathletes.
              Plan your week, open every activity, and read fitness and recovery together — with
              more data in view and far less to learn.
            </p>

            <div className="hero-actions rise" style={{ animationDelay: "0.22s" }}>
              <Link className="btn btn-primary btn-lg" href="/signup">
                <span>Sign up</span>
                <BetaTag />
              </Link>
              <a className="btn btn-secondary btn-lg" href="#compare">
                Compare with intervals.icu
              </a>
            </div>

            <ul className="hero-meta rise" style={{ animationDelay: "0.3s" }}>
              <li>Free in Beta</li>
              <li>No credit card</li>
              <li>Garmin, intervals.icu and Strava sync</li>
            </ul>

            <div className="preview rise" style={{ animationDelay: "0.42s" }}>
              <div className="hero-shots">
                <AppShot
                  src="/screenshots/screen-calendar.webp"
                  alt="The zone2.fyi training calendar in month view, with planned and finished sessions and daily resting heart rate, HRV, steps and sleep."
                  priority
                  className="shot-hero"
                />
                <PhoneShot
                  src="/screenshots/screen-recovery-phone.webp"
                  alt="The zone2.fyi Recovery screen on a phone: sleep 7h 53m, sleep score 82, HRV 64 ms, resting heart rate 52 bpm and 12,199 steps."
                  className="phone-hero"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="section features" id="features" aria-labelledby="features-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="features-title" className="statement">
                <span className="lead">Every feature intervals.icu gives you.</span>{" "}
                <span className="tail">None of the clutter.</span>
              </h2>
              <p className="section-sub">
                Everything you need to plan, review and recover, plus an AI Coach, Athlete Brain
                and Coach mode. Each screen puts the numbers first and keeps the controls out of
                the way.
              </p>
            </div>

            <div className="bento">
              <article className="tile span-7">
                <AppShot
                  src="/screenshots/screen-activities.webp"
                  alt="Stream charts for a morning run in zone2.fyi: heart rate, pace, cadence and elevation on one page."
                  className="tile-shot"
                />
                <div className="tile-copy">
                  <h3 className="tile-title">Every session, opened up</h3>
                  <p className="tile-text">
                    Power, heart rate, pace, cadence and elevation on one page, beside the route,
                    intervals, zones, splits and best efforts. See the weather at the start, or
                    upload a FIT, TCX, GPX or ZIP file.
                  </p>
                </div>
                <dl className="spec-list">
                  <div>
                    <dt>Streams</dt>
                    <dd>Power · HR · Pace · Cadence · Elevation</dd>
                  </div>
                  <div>
                    <dt>Found in every activity</dt>
                    <dd>Route, intervals, zones, splits, best efforts</dd>
                  </div>
                </dl>
              </article>

              <article className="tile span-5">
                <AppShot
                  src="/screenshots/screen-planning.webp"
                  alt="The Planning page with four ways to plan: Race plan, Plan with AI, Workout builder and Workout library."
                  className="tile-shot"
                />
                <div className="tile-copy">
                  <h3 className="tile-title">A race plan that fits real weeks</h3>
                  <p className="tile-text">
                    Pick a sport and distance for a week-by-week plan with key sessions, cutback
                    weeks and a taper. Or describe the goal to the AI planner and get a plan from
                    one prompt.
                  </p>
                </div>
                <ul className="tile-facts">
                  <li>Race plans from 5K to half Ironman</li>
                  <li>Plan with AI, workout builder, library</li>
                  <li>ZWO export and Garmin Connect sync</li>
                </ul>
              </article>

              <article className="tile span-4">
                <AppShot
                  src="/screenshots/screen-recovery.webp"
                  alt="Recovery for the demo athlete: sleep 7h 53m, sleep score 82, HRV 64 ms, resting heart rate 52 bpm, body battery 60, stress 21 and 12,199 steps."
                  className="tile-shot"
                />
                <div className="tile-copy">
                  <h3 className="tile-title">Recovery in context</h3>
                  <p className="tile-text">
                    Garmin sleep, HRV, resting heart rate, body battery, stress and readiness sit
                    beside your training load, with tips that say what to change today.
                  </p>
                </div>
              </article>

              <article className="tile span-4">
                <AppShot
                  src="/screenshots/screen-ai.webp"
                  alt="The AI Coach page asking “What should we look at?” with prompts about training load, recovery and upcoming workouts."
                  className="tile-shot"
                />
                <div className="tile-copy">
                  <h3 className="tile-title">Ask your own data</h3>
                  <p className="tile-text">
                    The built-in AI Coach reads your recent training, plans and recovery, then
                    answers in plain words. Attach a photo or a file, search the web, or plan a
                    week ahead.
                  </p>
                </div>
              </article>

              <article className="tile span-4">
                <AppShot
                  src="/screenshots/screen-progress.webp"
                  alt="Progress for the demo athlete: rank Disciplined, 3,063 XP, a 38-day activity streak and two streak freezes every Monday."
                  className="tile-shot"
                />
                <div className="tile-copy">
                  <h3 className="tile-title">Consistency you can see</h3>
                  <p className="tile-text">
                    Ranks, streaks, quests and badges reward showing up and resting well. They
                    never reward overtraining or extra volume.
                  </p>
                </div>
              </article>
            </div>

            <ul className="feature-list">
              {MORE_FEATURES.map((f) => (
                <li key={f.title}>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                </li>
              ))}
            </ul>

            <p className="feature-foot">
              Works today: Garmin Connect, intervals.icu, Strava automations, and FIT, TCX, GPX
              or ZIP upload. Your history stays with your providers and loads when you need it.
            </p>
          </div>
        </section>

        <section className="section compare" id="compare" aria-labelledby="compare-title">
          <div className="wrap">
            <div className="section-head">
              <h2 id="compare-title" className="statement">
                <span className="lead">Same depth.</span>{" "}
                <span className="tail">Cleaner surface.</span>
              </h2>
              <p className="section-sub">
                If you have outgrown a basic training log but find intervals.icu busy, zone2.fyi
                keeps the features you use every day and rebuilds the way you move through them.
              </p>
            </div>

            <div className="compare-card">
              <div className="compare-scroll">
                <table className="compare-table">
                  <caption className="sr-only">
                    Feature comparison between zone2.fyi and intervals.icu, December 2026
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Capability</th>
                      <th scope="col" className="col-zone">
                        zone2.fyi
                      </th>
                      <th scope="col">intervals.icu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMPARE_ROWS.map((r) => (
                      <tr key={r.label}>
                        <th scope="row">{r.label}</th>
                        <td className="col-zone" data-label="zone2.fyi">
                          <span className="cell-mark">
                            <Check size={14} />
                            <span>{r.zone2}</span>
                          </span>
                        </td>
                        <td className="col-other" data-label="intervals.icu">
                          {r.other}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="compare-foot">
              <p className="compare-note">
                Feature and pricing details checked against the public websites of zone2.fyi and
                intervals.icu, December 2026. zone2.fyi is an independent app and is not
                affiliated with intervals.icu.
              </p>
              <Link className="text-link" href="/compare/intervals-icu">
                Read the full comparison
                <ArrowRight />
              </Link>
            </div>
          </div>
        </section>

        <section className="band-dark" id="ai" aria-labelledby="ai-title">
          <div className="wrap band-grid">
            <div className="band-copy">
              <h2 id="ai-title" className="statement statement-light">
                <span className="lead">An AI coach that knows your week.</span>{" "}
                <span className="tail">Ask about load, recovery or the next session.</span>
              </h2>
              <p className="band-sub">
                The AI Coach reads your recent training, calendar and recovery. Ask why a session
                felt hard, whether you are at risk of overtraining, or what to do before race
                day. Plan a week from one prompt, attach a photo or file, or keep context in
                Athlete Brain.
              </p>
              <ul className="band-points">
                <li>Training load, recovery and session reviews in plain words</li>
                <li>Plan ahead from a short prompt and confirm changes before they land</li>
                <li>Images, files and web search in the same chat</li>
              </ul>
              <p className="band-note">
                Optional. Bring your own AI key, or use the server key when one is set.
              </p>
            </div>

            <div className="band-shot rise" style={{ animationDelay: "0.15s" }}>
              <AppShot
                src="/screenshots/screen-ai.webp"
                alt="The zone2.fyi AI Coach page with the golden hare, a prompt box and quick prompts for training load, recovery, sessions and planning ahead."
              />
              <p className="band-caption mono">AI Coach · built into zone2.fyi</p>
            </div>
          </div>
        </section>

        <section className="section cta" id="signup" aria-labelledby="cta-title">
          <div className="wrap cta-inner">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="cta-mascot"
              src="/icons/mascot/cheer.png"
              width={132}
              height={132}
              alt=""
              aria-hidden="true"
            />

            <h2 id="cta-title" className="statement cta-statement">
              <span className="lead">Free while we&rsquo;re in Beta.</span>{" "}
              <span className="tail">No card. No lock-in. Your data stays yours.</span>
            </h2>

            <div className="cta-actions">
              <Link className="btn btn-primary btn-lg" href="/signup">
                <span>Sign up</span>
                <BetaTag />
              </Link>
              <p className="cta-small">
                Gmail, or email and password. Setup takes about 3 minutes.{" "}
                <Link className="text-link text-link-sm" href="/login">
                  I already have an account
                </Link>
              </p>
            </div>

            <ul className="cta-includes">
              {CTA_INCLUDES.map((item) => (
                <li key={item}>
                  <Check size={15} />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="section faq" id="faq" aria-labelledby="faq-title">
          <div className="wrap faq-grid">
            <div className="faq-head">
              <h2 id="faq-title" className="statement">
                <span className="lead">Questions,</span> <span className="tail">answered.</span>
              </h2>
              <p className="section-sub">
                Still unsure about something? The Beta is the easiest way to see if zone2.fyi
                fits how you train.
              </p>
            </div>

            <div className="faq-list">
              {FAQS.map((f, i) => (
                <details key={f.q} open={i === 0}>
                  <summary>
                    <span>{f.q}</span>
                    <span className="faq-plus" aria-hidden="true" />
                  </summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="wrap">
          <div className="footer-top">
            <div className="footer-brand">
              <a className="brand brand-light" href="#top" aria-label="zone2.fyi, back to top">
                <LogoMark size={30} />
                <span>zone2.fyi</span>
              </a>
              <p>A clean, data-heavy home for your training week.</p>
            </div>

            <nav className="footer-cols" aria-label="Footer">
              <div>
                <p className="footer-col-title mono">Product</p>
                <ul>
                  <li>
                    <a href="#features">Features</a>
                  </li>
                  <li>
                    <a href="#compare">Compare with intervals.icu</a>
                  </li>
                  <li>
                    <a href="#ai">AI Coach</a>
                  </li>
                  <li>
                    <Link href="/signup">Sign up · Beta</Link>
                  </li>
                </ul>
              </div>
              <div>
                <p className="footer-col-title mono">Explore</p>
                <ul>
                  <li>
                    <Link href="/features">All features</Link>
                  </li>
                  <li>
                    <Link href="/compare">Compare tools</Link>
                  </li>
                  <li>
                    <Link href="/integrations">Integrations</Link>
                  </li>
                  <li>
                    <Link href="/blog">Training blog</Link>
                  </li>
                </ul>
              </div>
              <div>
                <p className="footer-col-title mono">Trust</p>
                <ul>
                  <li>
                    <Link href="/privacy">Privacy</Link>
                  </li>
                  <li>
                    <Link href="/security">Security</Link>
                  </li>
                  <li>
                    <Link href="/terms">Terms</Link>
                  </li>
                  <li>
                    <a href="/llms.txt">llms.txt</a>
                  </li>
                </ul>
              </div>
            </nav>
          </div>

          <div className="footer-bottom">
            <p>&copy; 2026 zone2.fyi · train@zone2.fyi</p>
            <p>
              Independent app. Not affiliated with intervals.icu, TrainingPeaks, Strava, Garmin,
              or Final Surge.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
