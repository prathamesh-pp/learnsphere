import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAddCartItemMutation, useDiscoverCoursesQuery, usePublishedCourseQuery } from "../../services/api";
import { message } from "../../App";

export function CourseDiscoveryPage() {
  const [filters, setFilters] = useState({ q: "", category: "", subcategory: "", difficulty: "", language: "", instructor: "", minPrice: "", maxPrice: "", sort: "newest", page: 1 });
  useEffect(() => { setFilters((current) => current.page === 1 ? current : { ...current, page: 1 }); }, [filters.q, filters.category, filters.subcategory, filters.difficulty, filters.language, filters.instructor, filters.minPrice, filters.maxPrice, filters.sort]);
  const minPricePaise = filters.minPrice.trim() === "" ? undefined : Number.isFinite(Number(filters.minPrice)) ? Math.round(Number(filters.minPrice) * 100) : undefined;
  const maxPricePaise = filters.maxPrice.trim() === "" ? undefined : Number.isFinite(Number(filters.maxPrice)) ? Math.round(Number(filters.maxPrice) * 100) : undefined;
  const { data, isLoading, isError } = useDiscoverCoursesQuery({
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(filters.category.trim() ? { category: filters.category.trim() } : {}),
    ...(filters.subcategory.trim() ? { subcategory: filters.subcategory.trim() } : {}),
    ...(filters.difficulty ? { difficulty: filters.difficulty } : {}),
    ...(filters.language.trim() ? { language: filters.language.trim() } : {}),
    ...(filters.instructor.trim() ? { instructor: filters.instructor.trim() } : {}),
    ...(minPricePaise !== undefined ? { minPricePaise } : {}),
    ...(maxPricePaise !== undefined ? { maxPricePaise } : {}),
    sort: filters.sort,
    page: filters.page,
    limit: 12,
  });
  const hasActiveFilters = [filters.q, filters.category, filters.subcategory, filters.difficulty, filters.language, filters.instructor].some((value) => value.trim() !== "") || filters.minPrice.trim() !== "" || filters.maxPrice.trim() !== "";
  const clearFilters = () => setFilters({ q: "", category: "", subcategory: "", difficulty: "", language: "", instructor: "", minPrice: "", maxPrice: "", sort: "newest", page: 1 });
  return <main className="page-wrap">
    <section className="hero"><div><div className="eyebrow">LEARN SOMETHING THAT MOVES YOU FORWARD</div><h1>Knowledge for your next step.</h1><p>Explore published courses, compare topics and prices, and learn at your own pace.</p></div><div className="hero-art"><span>✦</span><span>Learn at your pace</span></div></section>
    <form className="marketplace-filters" onSubmit={(event) => event.preventDefault()}>
      <label>Search courses<input value={filters.q} onChange={(event) => setFilters({ ...filters, q: event.target.value })} placeholder="Try design, leadership, Python" /></label>
      <label>Category<input value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value })} placeholder="Any category" /></label>
      <label>Subcategory<input value={filters.subcategory} onChange={(event) => setFilters({ ...filters, subcategory: event.target.value })} placeholder="Any subcategory" /></label>
      <label>Difficulty<select value={filters.difficulty} onChange={(event) => setFilters({ ...filters, difficulty: event.target.value })}><option value="">All levels</option><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></label>
      <label>Language<input value={filters.language} onChange={(event) => setFilters({ ...filters, language: event.target.value })} placeholder="Any language" /></label>
      <label>Instructor<input value={filters.instructor} onChange={(event) => setFilters({ ...filters, instructor: event.target.value })} placeholder="Instructor name" /></label>
      <label>Min price (INR)<input type="number" min="0" step="0.01" value={filters.minPrice} onChange={(event) => setFilters({ ...filters, minPrice: event.target.value })} /></label>
      <label>Max price (INR)<input type="number" min="0" step="0.01" value={filters.maxPrice} onChange={(event) => setFilters({ ...filters, maxPrice: event.target.value })} /></label>
      <label>Sort<select value={filters.sort} onChange={(event) => setFilters({ ...filters, sort: event.target.value })}><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="relevance">Relevance</option></select></label>
    </form>
    <div className="section-heading"><div><div className="eyebrow">COURSE CATALOG</div><h2>Find your next course</h2></div><span className="muted">{data?.data.total ?? data?.data.items.length ?? 0} courses</span></div>
    {isLoading ? <div className="center-state"><span className="spinner" />Loading courses...</div> : isError ? <div className="notice error">Courses could not be loaded. Try refreshing the page.</div> : data?.data.items.length ? <div className="course-grid">{data.data.items.map((course) => <Link className="course-card" to={`/courses/${course.id}`} key={course.id}>
      <div className="course-art"><span>{course.category.slice(0, 1).toUpperCase()}</span><small>{course.difficulty}</small></div><div className="course-card-body"><div className="eyebrow">{course.category} · {course.language.toUpperCase()}</div><h3>{course.title}</h3><p>{course.shortDescription}</p><div className="card-meta"><span>{course.organizationName ?? "LearnSphere"}</span><span>{course.estimatedDurationMinutes} min</span></div><strong>{course.pricing?.mode === "PAID" ? `₹${((course.pricing.currentPricePaise ?? course.pricing.pricePaise) / 100).toFixed(2)}` : "Free"}</strong></div>
    </Link>)}</div> : <div className="empty-state"><span className="empty-icon">✦</span><h3>{hasActiveFilters ? "No courses match these filters" : "No courses published yet"}</h3><p>{hasActiveFilters ? "Try a different search or browse all available courses." : "Check back soon for courses from LearnSphere instructors."}</p>{hasActiveFilters && <button className="button secondary" onClick={clearFilters}>Clear filters</button>}</div>}
    {!!data?.data.pages && data.data.pages > 1 && <div className="button-row pagination"><button className="button secondary" disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous</button><span>Page {filters.page} of {data.data.pages}</span><button className="button secondary" disabled={filters.page >= data.data.pages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</button></div>}
  </main>;
}

export function CourseDetailPage() {
  const { courseId = "" } = useParams(); const navigate = useNavigate();
  const query = usePublishedCourseQuery(courseId, { skip: !courseId }); const [addCart, cartResult] = useAddCartItemMutation();
  const course = query.data?.data.course;
  if (query.isLoading) return <div className="center-state"><span className="spinner" />Loading course...</div>;
  if (!course) return <main className="page-wrap"><div className="notice error">{query.isError ? message(query.error) : "This course is unavailable."}</div><Link to="/courses">Back to courses</Link></main>;
  const join = async () => { try { await addCart(course.id).unwrap(); navigate("/cart"); } catch { /* Mutation state below provides feedback. */ } };
  const lessons = query.data?.data.lessons ?? []; const sections = query.data?.data.sections ?? course.sections ?? [];
  const renderLessons = (items: typeof lessons) => items.map((lesson, index) => <div className="outline-row" key={lesson.id}><span className="lesson-number">{String(index + 1).padStart(2, "0")}</span><span><b>{lesson.title}</b><small>{lesson.estimatedDurationMinutes} min</small></span><span className="lock-mark" role="img" aria-label="Locked until enrollment">Locked</span></div>);
  return <main className="page-wrap"><Link className="back-link" to="/courses">← Course catalog</Link><section className="detail-hero"><div><div className="eyebrow">{course.category} · {course.difficulty}</div><h1>{course.title}</h1><p>{course.shortDescription}</p><div className="detail-facts"><span>{course.estimatedDurationMinutes} min</span><span>{course.organizationName ?? "LearnSphere"}</span><span>{course.language.toUpperCase()}</span></div></div><div className="detail-action">{query.data?.data.enrollment ? <Link to="/learn" className="button primary">Continue learning</Link> : <button className="button primary" disabled={cartResult.isLoading} onClick={() => void join()}>{course.pricing?.mode === "PAID" ? `Add to cart · ₹${((course.pricing.currentPricePaise ?? course.pricing.pricePaise) / 100).toFixed(2)}` : "Enroll for free"}</button>}{cartResult.isError && <small className="inline-error">{message(cartResult.error)}</small>}</div></section><div className="content-columns"><section className="prose-panel"><div className="eyebrow">ABOUT THIS COURSE</div><h2>What you’ll learn</h2><p className="long-copy">{course.description}</p>{course.learningObjectives.length > 0 && <ul className="objective-list">{course.learningObjectives.map((item) => <li key={item}>{item}</li>)}</ul>}{course.prerequisites.length > 0 && <><h3>Before you begin</h3><ul>{course.prerequisites.map((item) => <li key={item}>{item}</li>)}</ul></>}</section><aside className="lesson-outline"><div className="eyebrow">COURSE CONTENT</div><h3>{lessons.length} lessons</h3>{sections.slice().sort((a, b) => a.position - b.position).map((section) => <section className="outline-section" key={section.id}><h4>{section.title}</h4>{renderLessons(lessons.filter((lesson) => lesson.sectionId === section.id))}</section>)}{renderLessons(lessons.filter((lesson) => !lesson.sectionId))}<p className="muted small">Enroll to access lesson content and track your progress.</p></aside></div></main>;
}
