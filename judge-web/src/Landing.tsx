import { useEffect, useRef, useState, type MouseEvent } from 'react';
import LandingMagnet from './components/LandingMagnet';
import { type AtcSession } from './platform/authClient';
import './landing.css';

type LandingProps = { onRun: () => void; onExplore: () => void; busy: boolean; session?: AtcSession | null; authState?: 'loading' | 'ready' | 'unconfigured'; signingIn?: boolean; onSignIn?: () => void; onSignOut?: () => void; onOpenWorkspace?: () => void; signInNote?: string | null };

function IconArrow({ diagonal = false }: { diagonal?: boolean }) {
  return diagonal
    ? <svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M3 13 13 3M5 3h8v8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg>
    : <svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M2.5 8h10M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg>;
}

function Mark() {
  // Original evidence mark: one shared action forks into one versus two durable effects.
  return <svg className="atc-landing__mark" aria-hidden="true" viewBox="0 0 64 64" fill="none">
    <rect x="1" y="1" width="62" height="62" rx="31" fill="#55E0BB"/>
    <path d="M14 32h10m0 0 9-13h14M24 32l9 13h7" stroke="#0b1212" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
    <circle cx="13" cy="32" r="4" fill="#0b1212"/><circle cx="49" cy="19" r="4.5" fill="#0b1212"/>
    <circle cx="43" cy="45" r="4" fill="#0b1212"/><circle cx="53" cy="45" r="4" fill="#0b1212"/>
  </svg>;
}

// Original orbital geometry; the visual reference informs composition, not code or media.
// A fixed-seed field avoids hydration/test nondeterminism and redraws only while visible.
function OrbitalScene() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let frame = 0, width = 0, height = 0, visible = true, disposed = false;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const reduced = () => motion.matches;
    let seed = 17341;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const stars = Array.from({length: 54}, () => ({x: random(), y: random(), r: 0.35 + random() * 0.85, a: 0.12 + random() * 0.31, p: random() * Math.PI * 2}));
    const draw = (time: number) => {
      if (disposed || width === 0 || height === 0) return;
      ctx.clearRect(0, 0, width, height);
      const phone = width < 700;
      const scroll = reduced() ? 0 : Math.max(0, -canvas.getBoundingClientRect().top);
      const cx = width / 2, cy = phone ? height * .45 : height * .46 + scroll * .2;
      const expansion = reduced() ? 0 : Math.min(scroll / Math.max(height, 1), 1) * (phone ? 55 : width * .094);
      const rx = (phone ? Math.max(235, width * .66) : width * .438) + expansion;
      const ry = (phone ? height * .56 : width * .438) + expansion * .6;
      const t = reduced() ? 0 : time * .00025;
      const fade = ctx.createLinearGradient(0, 0, 0, height * .87);
      fade.addColorStop(0, 'rgba(67,220,174,0.95)');
      fade.addColorStop(.44, 'rgba(51,179,144,0.8)');
      fade.addColorStop(.74, 'rgba(41,111,94,0.27)');
      fade.addColorStop(1, 'rgba(11,18,18,0)');
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = fade;
      ctx.globalAlpha = reduced() ? 1 : Math.max(.06, 1 - Math.pow(scroll / Math.max(height, 1), 1.6) * 1.2);
      for (let i = 0; i < 9; ++i) {
        const offset = (i - 4) * (phone ? 3 : 6.2);
        const breath = Math.sin(t + i * .16) * (phone ? 1.2 : 3);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx + offset + breath, ry + offset + breath, 0, Math.PI * .85, Math.PI * 2.15);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        if (phone && i > 30) break;
        const pulse = reduced() ? 1 : (.8 + .2 * Math.sin(t * 1.5 + s.p));
        ctx.fillStyle = 'rgba(181,224,207,' + (s.a * pulse) + ')';
        ctx.beginPath(); ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2); ctx.fill();
      }
    };
    const tick = (time: number) => {
      frame = 0;
      draw(time);
      if (!disposed && visible && !document.hidden && !reduced()) frame = requestAnimationFrame(tick);
    };
    const resume = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!visible || document.hidden || disposed) return;
      if (reduced()) draw(0); else frame = requestAnimationFrame(tick);
    };
    const resize = () => {
      const rect = canvas.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 1.75);
      width = rect.width; height = rect.height;
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw(0); resume();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => {visible = entry.isIntersecting; resume();}, {rootMargin: '20px'});
    visibility.observe(canvas);
    document.addEventListener('visibilitychange', resume);
    motion.addEventListener('change', resume);
    resize();
    return () => { disposed = true; observer.disconnect(); visibility.disconnect(); document.removeEventListener('visibilitychange', resume); motion.removeEventListener('change', resume); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return <div className="atc-landing__orbital" aria-hidden="true">
    <svg className="atc-landing__fallback" viewBox="0 0 1440 700" preserveAspectRatio="xMidYMid slice">
      <defs><linearGradient id="atcArcFade" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#55e0bb" stopOpacity=".24"/><stop offset="1" stopColor="#1b3d33" stopOpacity="0"/></linearGradient></defs>
      {Array.from({length: 7}, (_, i) => <ellipse key={i} cx="720" cy="320" rx={620 + i * 5} ry={465 + i * 5} fill="none" stroke="url(#atcArcFade)" strokeWidth=".7"/>)}
    </svg>
    <canvas ref={ref}/>
    <div className="atc-landing__horizon"/>
  </div>;
}

function AccountChip({ session, onSignOut, onOpenWorkspace }: { session: AtcSession; onSignOut?: () => void; onOpenWorkspace?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const click = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', click); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', click); document.removeEventListener('keydown', key); };
  }, [open]);
  const name = session.user.name || session.user.email || 'Signed in';
  const initial = (name.trim()[0] ?? 'A').toUpperCase();
  return <div className="atc-landing__account" ref={box}>
    <button type="button" className="atc-landing__account-trigger" aria-expanded={open} aria-label={'Account: '+name} aria-haspopup="menu" onClick={() => setOpen(v => !v)}>
      <span className="atc-landing__avatar" aria-hidden="true">{initial}</span>
      <span className="atc-landing__account-name">{name}</span>
    </button>
    {open && <div className="atc-landing__account-menu" role="menu" aria-label="Account">
      <span className="atc-landing__menu-label">WORKSPACE</span>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onOpenWorkspace?.(); }}>Open my workspace</button>
      <button type="button" role="menuitem" onClick={() => { setOpen(false); onSignOut?.(); }}>Sign out</button>
      <span className="atc-landing__account-foot">Your data stays in your workspace and can be exported or deleted at any time.</span>
    </div>}
  </div>;
}

function AuthAffordance({ session, authState, signingIn, onSignIn, signInNote }: { session?: AtcSession | null; authState?: 'loading' | 'ready' | 'unconfigured'; signingIn?: boolean; onSignIn?: () => void; signInNote?: string | null }) {
  if (authState === 'loading') return <span className="atc-landing__auth-loading" aria-hidden="true"/>;
  if (session) return null;
  if (authState === 'unconfigured') {
    return signInNote
      ? <span className="atc-landing__auth-note" title={signInNote}>Sign-in unavailable</span>
      : null;
  }
  return <button type="button" className="atc-landing__signin" aria-label="Sign in with Google" disabled={signingIn} onClick={onSignIn}><span className="signin-full">{signingIn ? 'Opening sign-in…' : 'Sign in with Google'}</span><span className="signin-short" aria-hidden="true">{signingIn ? '…' : 'Sign in'}</span><svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M2.5 8h10M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg></button>;
}

export default function Landing({onRun, onExplore, busy, session, authState, signingIn, onSignIn, onSignOut, onOpenWorkspace, signInNote}: LandingProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const chapter = useRef<HTMLElement>(null);
  const chapterHeading = useRef<HTMLHeadingElement>(null);
  const scrollToChapter = (event?: MouseEvent<HTMLElement>) => {
    event?.preventDefault();
    setMenuOpen(false);
    const heading = chapterHeading.current;
    heading?.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    heading?.focus({preventScroll: true});
  };
  useEffect(() => {
    const section = chapter.current;
    if (!section) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let pending = 0;
    const paint = () => {
      pending = 0;
      const box = section.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, (innerHeight - box.top) / (innerHeight + box.height)));
      section.style.setProperty('--chapter-limb-shift', motion.matches ? '0px' : (45 - progress * 125).toFixed(2) + 'px');
      section.style.setProperty('--chapter-warmth', motion.matches ? '.7' : Math.max(.12, 1 - progress * .96).toFixed(2));
    };
    const sync = () => { if (!pending) pending = requestAnimationFrame(paint); };
    window.addEventListener('scroll', sync, {passive: true}); window.addEventListener('resize', sync);
    motion.addEventListener('change', sync); paint();
    return () => { window.removeEventListener('scroll', sync); window.removeEventListener('resize', sync); motion.removeEventListener('change', sync); if (pending) cancelAnimationFrame(pending); };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); trigger.current?.focus(); } };
    const click = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('keydown', key); document.addEventListener('pointerdown', click);
    return () => { document.removeEventListener('keydown', key); document.removeEventListener('pointerdown', click); };
  }, [menuOpen]);
  const run = () => {setMenuOpen(false); onRun();};
  const explore = () => {setMenuOpen(false); onExplore();};

  return <section className="atc-landing" aria-label="After the Click introduction">
    <div className="atc-landing__hero">
    <OrbitalScene/>
    <header className="atc-landing__header">
      <a className="atc-landing__identity" href="#" aria-label="After the Click home"><Mark/></a>
      <div className="atc-landing__header-center">AFTER<span className="atc-landing__brand-dot">.</span>THE<span className="atc-landing__brand-dot">.</span>CLICK</div>
      <div className="atc-landing__header-actions">
        <nav className="atc-landing__header-nav" aria-label="Main navigation">
          <a href="#workbench" onClick={e => { e.preventDefault(); setMenuOpen(false); explore(); }}>Demo</a>
          <a href="#atc-landing-chapter-heading" onClick={scrollToChapter}>Evidence</a>
          <a href="#developer-explorer" onClick={() => setMenuOpen(false)}>Workspace</a>
          <a href="#method" onClick={() => setMenuOpen(false)}>Method</a>
          <a href="https://github.com/PrathamKapoor/After-the-Click/tree/review/openverse-build652" target="_blank" rel="noreferrer">Source <IconArrow diagonal/></a>
        </nav>
        {session
          ? <AccountChip session={session} onSignOut={onSignOut} onOpenWorkspace={onOpenWorkspace}/>
          : <AuthAffordance session={session} authState={authState} signingIn={signingIn} onSignIn={onSignIn} signInNote={signInNote}/>}
        <button className="atc-landing__menu-trigger" ref={trigger} type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={menuOpen} aria-controls="atc-landing-menu" onClick={() => setMenuOpen(v => !v)}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d={menuOpen ? 'M6 6l12 12M18 6 6 18' : 'M4 9h16M4 15h16'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></button>
        { menuOpen && <nav id="atc-landing-menu" className="atc-landing__menu" ref={menu} aria-label="Mobile navigation"><span className="atc-landing__menu-label">01 / NAVIGATION</span><a href="#workbench" onClick={e => { e.preventDefault(); setMenuOpen(false); explore(); }}>Demo<IconArrow/></a><a href="#atc-landing-chapter-heading" onClick={scrollToChapter}>Evidence<IconArrow/></a><a href="#developer-explorer" onClick={() => setMenuOpen(false)}>Workspace<IconArrow/></a><a href="#method" onClick={() => setMenuOpen(false)}>Method<IconArrow/></a><a href="https://github.com/PrathamKapoor/After-the-Click/tree/review/openverse-build652" target="_blank" rel="noreferrer">Source<IconArrow diagonal/></a></nav> }
      </div>
    </header>

    <div className="atc-landing__content">
      <div className="atc-landing__eyebrow"><span className="atc-landing__mini-line"/> RELEASE BEHAVIOR VERIFICATION <span className="atc-landing__mini-line"/></div>
      <h1>Same success. <span>Different consequences.</span></h1>
      <p className="atc-landing__subtitle">The booking timed out. You tried again. Both releases say success, but did the second one queue two confirmations?</p>
      <div className="atc-landing__actions">
        <button type="button" className="atc-landing__primary" onClick={run} disabled={busy}>{busy ? 'Investigating…' : 'Run live investigation'}<IconArrow/></button>
        <LandingMagnet disabled={false} padding={20} magnetStrength={7} maxOffset={3} wrapperClassName="atc-landing__magnet"><button type="button" className="atc-landing__secondary" onClick={explore}>Explore the workbench <svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M8 2.5v10M4 8.5l4 4 4-4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg></button></LandingMagnet>
      </div>
      <div className="atc-landing__proof-strip" aria-label="Illustrative seeded scenario">
        <div className="atc-landing__proof-strip-head"><span>ILLUSTRATIVE SEEDED SCENARIO</span><span>Until a live run</span></div>
        <div className="atc-landing__proof-strip-grid">
          <div><span>Retry response</span><strong>HTTP 504 <i aria-hidden="true">→</i> 200</strong></div>
          <div><span>Booking records</span><strong>A 1 <i aria-hidden="true">·</i> B 1</strong></div>
          <div><span>Confirmation jobs</span><strong>A 1 <i aria-hidden="true">·</i> B <em>2</em></strong><small>One extra job</small></div>
        </div>
      </div>
    </div>
    <button type="button" className="atc-landing__scroll" onClick={scrollToChapter} aria-label="Scroll to the evidence story"><span>SCROLL</span><svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M8 2.5v10M4 8.5l4 4 4-4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
    </div>
    <section className="atc-landing__chapter" ref={chapter} aria-labelledby="atc-landing-chapter-heading">
      <div className="atc-landing__planet" aria-hidden="true"><div className="atc-landing__planet-rim"/></div>
      <div className="atc-landing__chapter-inner">
        <div className="atc-landing__chapter-title"><span>00 / THE EVIDENCE</span><h2 id="atc-landing-chapter-heading" ref={chapterHeading} tabIndex={-1}>The screen is not<br/>the evidence.</h2></div>
        <div className="atc-landing__chapter-details">
          <p>Same request. Same response. Two independently observed outcomes. After the Click compares the durable records that remain.</p>
      <div className="atc-landing__proof" aria-label="Illustrative seeded comparison">
        <div className="atc-landing__proof-title"><span><i/> SAME-PROMISE CHECK</span><span className="atc-landing__illustrative">ILLUSTRATIVE SEEDED SCENARIO</span></div>
        <table>
          <caption className="atc-landing__sr-only">Illustrative comparison of two seeded releases before a live run</caption>
          <thead><tr><th scope="col">Observed effect</th><th scope="col"><span className="atc-landing__badge">A</span> Reference</th><th scope="col"><span className="atc-landing__badge atc-landing__badge--candidate">B</span> Candidate</th></tr></thead>
          <tbody>
            <tr><th scope="row">Screen</th><td><span className="atc-landing__success"><i/>Request processed</span></td><td><span className="atc-landing__success"><i/>Request processed</span></td></tr>
            <tr><th scope="row">Booking records</th><td className="atc-landing__num">1</td><td className="atc-landing__num">1</td></tr>
            <tr className="atc-landing__contradiction"><th scope="row">Confirmation jobs <span>AT MOST ONE</span></th><td className="atc-landing__num">1</td><td className="atc-landing__num"><span className="atc-landing__two">2 <span>+1 JOB</span></span></td></tr>
          </tbody>
        </table>
        <div className="atc-landing__proof-footer"><span><i/> Identical response ≠ identical state.</span><span>Email delivery not established.</span></div>
      </div>
        </div>
      </div>
    </section>
    <div className="atc-landing__edge" aria-hidden="true"><span/><i/><span/></div>
  </section>;
}
