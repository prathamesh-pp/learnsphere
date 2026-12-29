import { Link } from "react-router-dom";
import { useDiscoverCoursesQuery, useJobSearchQuery } from "../services/api";
import { BrandLogo } from "../components/BrandLogo";

const sampleCourses = [
  { category: "Product", title: "Product thinking, from idea to impact", level: "Beginner", symbol: "P" },
  { category: "Data", title: "Python for everyday data work", level: "All levels", symbol: "D" },
  { category: "Design", title: "Designing clear digital experiences", level: "Intermediate", symbol: "D" },
];

export function LandingPage() {
  const courses = useDiscoverCoursesQuery({ limit: 3, sort: "newest" });
  const roles = useJobSearchQuery({ limit: 2, sort: "newest" });
  const liveCourses = courses.data?.data.items ?? [];

  return <main className="marketing-page">
    <section className="marketing-hero">
      <div className="marketing-hero-copy">
        <span className="eyebrow eyebrow-dark"><span className="eyebrow-dot" /> A learning space for what comes next</span>
        <h1>Learn with purpose.<br /><em>Move with confidence.</em></h1>
        <p>Build useful skills, make steady progress, and find your next opportunity in one thoughtful place.</p>
        <div className="hero-actions"><Link className="button button-dark" to="/courses">Explore courses <ArrowIcon /></Link><Link className="button button-plain" to="/register">Create a free account</Link></div>
        <div className="hero-note"><span className="hero-note-icon"><CheckIcon /></span><span>Learn at your pace, with your progress saved along the way.</span></div>
      </div>
      <div className="hero-visual" aria-label="A preview of a LearnSphere learning plan">
        <div className="visual-orbit orbit-one" /><div className="visual-orbit orbit-two" />
        <div className="visual-label"><span className="visual-live-dot" /> YOUR NEXT CHAPTER</div>
        <div className="visual-card visual-card-main">
          <div className="visual-card-top"><span className="visual-kicker">LEARNING PLAN · PREVIEW</span><span className="visual-dots">•••</span></div>
          <div className="visual-course-mark"><span>01</span><span>FOUNDATIONS</span></div>
          <h2>Build skills that<br />open new doors.</h2>
          <div className="visual-progress-label"><span>Learning path</span><span>4 steps</span></div>
          <div className="visual-progress"><i /><i /><i /><i /></div>
          <div className="visual-course-footer"><div className="visual-avatar">LS</div><span>Make progress, one lesson at a time.</span></div>
        </div>
        <div className="visual-float visual-float-top"><span className="float-icon float-icon-sun">↗</span><span><b>Keep going</b><small>Small steps add up</small></span></div>
        <div className="visual-float visual-float-bottom"><span className="float-icon float-icon-leaf"><CheckIcon /></span><span><b>Your pace, your path</b><small>Built around real life</small></span></div>
        <div className="visual-decoration">LS<span>·</span></div>
      </div>
    </section>

    <section className="trust-strip" aria-label="LearnSphere platform areas"><span>ONE SPACE TO GROW</span><div><span>Learn</span><i /> <span>Practice</span><i /> <span>Connect</span><i /> <span>Progress</span></div></section>

    <section className="marketing-section" id="journey">
      <div className="section-intro"><span className="eyebrow">A CLEARER WAY FORWARD</span><h2>Everything you need<br />to keep moving.</h2><p>Learning works better when the next step is easy to see.</p></div>
      <div className="path-grid">
        <article className="path-card path-card-learning"><div className="path-index">01 <span>LEARN</span></div><div className="path-art path-art-book"><div className="book-page"><span>LESSON NOTES</span><b>Ideas become<br />capability.</b><i /><i /><i /></div><div className="book-spine" /></div><h3>Build skills that travel</h3><p>Explore practical courses and follow a curriculum that makes progress feel manageable.</p><Link to="/courses" className="text-link">Browse the catalog <ArrowIcon /></Link></article>
        <article className="path-card path-card-career"><div className="path-index">02 <span>GROW</span></div><div className="path-art path-art-career"><div className="career-window"><span className="window-dots">•••</span><div className="career-window-line" /><div className="career-window-row"><i /><span /><b /></div><div className="career-window-row short"><i /><span /><b /></div><div className="career-window-row"><i /><span /><b /></div></div><div className="career-spark">↗</div></div><h3>Turn learning into momentum</h3><p>Connect your skills to career opportunities and take the next step with purpose.</p><Link to="/career" className="text-link">Explore career paths <ArrowIcon /></Link></article>
        <article className="path-card path-card-community"><div className="path-index">03 <span>CONNECT</span></div><div className="path-art path-art-community"><div className="community-shape shape-a">A</div><div className="community-shape shape-b">M</div><div className="community-shape shape-c">S</div><div className="community-thread thread-a" /><div className="community-thread thread-b" /><span className="community-caption">BETTER, TOGETHER</span></div><h3>Learn alongside people</h3><p>Share ideas, ask questions and find encouragement from a growing learning community.</p><Link to="/community" className="text-link">Visit the community <ArrowIcon /></Link></article>
      </div>
    </section>

    <section className="catalog-preview" id="courses">
      <div className="catalog-heading"><div><span className="eyebrow">FIND YOUR NEXT SKILL</span><h2>Start with something<br />that matters to you.</h2></div><Link className="button button-outline" to="/courses">View all courses <ArrowIcon /></Link></div>
      {courses.isError && <p className="connection-inline" role="status">Live catalog is not connected right now. Preview courses are labeled below.</p>}
      <div className="preview-course-grid">{liveCourses.length ? liveCourses.map((course, index) => <Link key={course.id} to={`/courses/${course.id}`} className={`preview-course preview-course-${index + 1}`}><div className="preview-course-art"><span>{course.category.slice(0, 1).toUpperCase()}</span><small>{course.difficulty}</small></div><div className="preview-course-copy"><span className="eyebrow">{course.category} · {course.language.toUpperCase()}</span><h3>{course.title}</h3><p>{course.shortDescription}</p><div className="preview-course-meta"><span>{course.estimatedDurationMinutes} min</span><b>{course.pricing?.mode === "PAID" ? `₹${((course.pricing.currentPricePaise ?? course.pricing.pricePaise) / 100).toFixed(0)}` : "Free"}</b></div></div></Link>) : sampleCourses.map((course, index) => <article key={`${course.category}-${course.title}`} className={`preview-course preview-course-${index + 1} preview-course-sample`}><div className="preview-course-art"><span>{course.symbol}</span><small>Sample</small></div><div className="preview-course-copy"><span className="eyebrow">{course.category} · SAMPLE PREVIEW</span><h3>{course.title}</h3><p>Example course card. Live course details load from the LearnSphere catalog.</p><div className="preview-course-meta"><span>{course.level}</span><b>Preview</b></div></div></article>)}</div>
      {!courses.isLoading && liveCourses.length === 0 && <span className="sample-disclaimer">Sample previews are illustrative and are not published courses.</span>}
    </section>

    <section className="career-band" id="career"><div className="career-band-copy"><span className="eyebrow">YOUR NEXT OPPORTUNITY</span><h2>Let your skills<br />take you somewhere.</h2><p>Explore real opportunities and connect your learning to the work you want to do.</p><Link className="button button-light" to="/jobs">Explore opportunities <ArrowIcon /></Link></div><div className="career-band-panel"><div className="career-band-top"><span>CAREER BOARD</span><Link to="/jobs">View all <ArrowIcon /></Link></div>{roles.data?.data.items.length ? roles.data.data.items.slice(0, 2).map((role) => <Link key={role._id} to={`/jobs/${role._id}`} className="career-role"><span className="role-mark">{role.company?.name?.slice(0, 1) ?? "L"}</span><span className="role-copy"><b>{role.title}</b><small>{role.company?.name ?? "Company"} · {role.location || role.workMode}</small></span><ArrowIcon /></Link>) : roles.isError ? <div className="career-role-empty"><b>Career board is temporarily unavailable</b><small>Try browsing opportunities again in a moment.</small><Link to="/jobs">Open career board <ArrowIcon /></Link></div> : <div className="career-role-empty"><b>Opportunities that fit your next step</b><small>Explore published roles and internships from the career board.</small><Link to="/jobs">Browse opportunities <ArrowIcon /></Link></div>}<div className="career-band-foot"><span className="foot-check"><CheckIcon /></span>Build your skills. Find your direction.</div></div></section>

    <section className="closing-section" id="about"><div className="closing-mark">LS<span>·</span></div><span className="eyebrow">YOUR FUTURE IS A PRACTICE</span><h2>Make the next step<br /><em>your own.</em></h2><p>Start with curiosity. Keep showing up. See where it takes you.</p><div className="hero-actions"><Link className="button button-dark" to="/register">Get started <ArrowIcon /></Link><Link className="button button-plain" to="/login">Already have an account?</Link></div></section>
    <footer className="marketing-footer"><Link to="/" className="brand"><BrandLogo /></Link><span>Learn with purpose. Move with confidence.</span><div><Link to="/courses">Courses</Link><Link to="/career">Career</Link><Link to="/community">Community</Link><Link to="/about">About</Link></div><small>© {new Date().getFullYear()} LearnSphere</small></footer>
  </main>;
}

export function CareerEntryPage() {
  const roles = useJobSearchQuery({ limit: 6, sort: "newest" });
  return <main className="page-wrap entry-page"><div className="entry-hero entry-career"><div><span className="eyebrow">CAREER PATHS</span><h1>Put your next skill to work.</h1><p>Discover published roles and internships, save opportunities and build your career profile.</p></div><div className="entry-illustration entry-illustration-career"><span>↗</span><i /><i /><i /></div></div><div className="page-title-row"><div><span className="eyebrow">OPPORTUNITIES</span><h2>Explore open roles</h2></div><Link className="button button-outline" to="/jobs">Open career board <ArrowIcon /></Link></div>{roles.isLoading ? <div className="skeleton-list" aria-label="Loading opportunities"><i /><i /><i /></div> : roles.isError ? <section className="empty-panel"><h3>Career board unavailable</h3><p>We couldn't reach the opportunity service. Your account and career data have not been changed.</p><button className="button button-outline" onClick={() => void roles.refetch()}>Try again</button></section> : roles.data?.data.items.length ? <div className="entry-opportunity-list">{roles.data.data.items.map((role) => <Link to={`/jobs/${role._id}`} className="entry-opportunity" key={role._id}><span className="role-mark">{role.company?.name?.slice(0, 1) ?? "L"}</span><span><b>{role.title}</b><small>{role.company?.name ?? "Company"} · {role.location || role.workMode}</small></span><ArrowIcon /></Link>)}</div> : <section className="empty-panel"><h3>No published opportunities yet</h3><p>When organizations publish roles, they’ll appear here.</p><Link className="button button-outline" to="/jobs">Visit the career board</Link></section>}<section className="entry-links"><Link to="/profile/career"><span className="eyebrow">YOUR PROFILE</span><b>Share your career interests</b><small>Update skills, preferences and recruiter discovery settings.</small><ArrowIcon /></Link><Link to="/courses"><span className="eyebrow">KEEP LEARNING</span><b>Build your next capability</b><small>Explore courses that support your goals.</small><ArrowIcon /></Link></section></main>;
}

export function AboutPage() {
  return <main className="page-wrap about-page"><Link className="back-link" to="/">← Home</Link><section className="entry-hero"><div><span className="eyebrow">ABOUT LEARNSPHERE</span><h1>Learning should make the next step clearer.</h1><p>LearnSphere brings courses, learning progress, career opportunities and community into one connected experience.</p><Link className="button button-dark" to="/courses">Explore LearnSphere <ArrowIcon /></Link></div></section><div className="about-values"><article><span>01</span><h2>Learn with purpose</h2><p>Find practical learning paths and keep your progress in view.</p></article><article><span>02</span><h2>Grow with support</h2><p>Connect with peers, mentors and opportunities as your skills develop.</p></article><article><span>03</span><h2>Move at your pace</h2><p>Build a learning routine that fits into the life you already have.</p></article></div></main>;
}

export function ProfileEntryPage() {
  return <main className="page-wrap profile-entry"><span className="eyebrow">YOUR PROFILE</span><h1>A profile that grows with you.</h1><p>Keep your social profile and career preferences up to date. You control what is visible to recruiters.</p><div className="entry-links"><Link to="/profile/career"><span className="eyebrow">CAREER PROFILE</span><b>Manage skills and preferences</b><small>Update your experience, interests and recruiter discovery settings.</small><ArrowIcon /></Link><Link to="/community"><span className="eyebrow">COMMUNITY</span><b>Connect with learners</b><small>Join conversations, share progress and find your people.</small><ArrowIcon /></Link></div></main>;
}

export function ArrowIcon() { return <svg aria-hidden="true" viewBox="0 0 20 20" className="arrow-icon"><path d="M4 10h11M10 4l6 6-6 6" /></svg>; }
function CheckIcon() { return <svg aria-hidden="true" viewBox="0 0 20 20" className="check-icon"><path d="m4 10 4 4 8-9" /></svg>; }
