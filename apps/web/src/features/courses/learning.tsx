import { useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useCompleteLessonMutation, useCourseCompletionQuery, useLessonContentQuery, useMyEnrollmentQuery, useMyEnrollmentsQuery, useRecordVideoProgressMutation, useStudentMediaAccessQuery } from "../../services/api";
import { message } from "../../App";

export function LearningDashboardPage() {
  const { data, isLoading, isError } = useMyEnrollmentsQuery(); const list = data?.data.enrollments ?? [];
  return <main className="page-wrap"><div className="page-title-row"><div><div className="eyebrow">YOUR LEARNING</div><h1>Keep your momentum</h1><p className="muted">Pick up where you left off and celebrate every completed lesson.</p></div><Link className="button secondary" to="/courses">Explore courses</Link><Link className="button quiet" to="/certificates">My certificates</Link></div>
    {isLoading ? <div className="center-state"><span className="spinner" />Loading your courses…</div> : isError ? <div className="notice error">Your learning could not be loaded.</div> : list.length ? <div className="learning-grid">{list.map(({ enrollment, course }) => <Link className="learning-card" to={`/learn/${enrollment.id}`} key={enrollment.id}><div className="learning-card-top"><span className="mini-art">{course.title.slice(0, 1).toUpperCase()}</span><span className={`status-pill ${enrollment.status}`}>{enrollment.status}</span></div><h3>{course.title}</h3><p>{course.shortDescription}</p><div className="progress-meta"><span>{enrollment.progress.completedLessons} of {enrollment.progress.totalLessons} lessons</span><b>{enrollment.progress.percent}%</b></div><div className="progress-track"><span style={{ width: `${enrollment.progress.percent}%` }} /></div><span className="continue-link">{enrollment.status === "completed" ? "Review course" : "Continue learning"} →</span></Link>)}</div> : <div className="empty-state"><span className="empty-icon">↗</span><h3>Your learning journey starts here</h3><p>Enroll in a course and your progress will show up here.</p><Link className="button primary" to="/courses">Browse courses</Link></div>}
  </main>;
}

export function lessonContentError(error: unknown): { title: string; detail: string; retryable: boolean } {
  const status = typeof error === "object" && error !== null && "status" in error ? (error as { status?: number | string }).status : undefined;
  if (status === 401) return { title: "Your session has expired", detail: "Sign in again to continue learning.", retryable: false };
  if (status === 403) return { title: "Lesson access denied", detail: message(error), retryable: false };
  if (status === 404) return { title: "Lesson unavailable", detail: "This lesson may have been unpublished or removed.", retryable: false };
  return { title: "We could not load this lesson", detail: message(error), retryable: true };
}

export function LessonLoadError({ error, retry }: { error: unknown; retry: () => void }) {
  const state = lessonContentError(error);
  return <div className="lesson-load-error" role="alert"><h2>{state.title}</h2><p>{state.detail}</p>{state.retryable && <button className="button secondary" onClick={retry}>Retry</button>}</div>;
}

function ProtectedDownloadLink({ courseId, lessonId, assetId, fileName }: { courseId: string; lessonId: string; assetId: string; fileName: string }) {
  const access = useStudentMediaAccessQuery({ courseId, lessonId, assetId, disposition: "attachment" });
  if (access.isLoading) return <span role="status">Preparing secure download…</span>;
  if (access.isError || !access.data) return <span role="alert">Download unavailable. <button className="button quiet compact" onClick={() => void access.refetch()}>Retry</button></span>;
  return <a href={access.data.data.grant.url} download={fileName} rel="noreferrer">Download {fileName}</a>;
}

export function LearningPage() {
  const { enrollmentId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const query = useMyEnrollmentQuery(enrollmentId, { skip: !enrollmentId });
  const completion = useCourseCompletionQuery(query.data?.data.course.id ?? "", { skip: !query.data });
  const [complete, result] = useCompleteLessonMutation();
  const [recordVideo, videoResult] = useRecordVideoProgressMutation();
  const [activeLesson, setActiveLesson] = useState("");
  const lastVideoReport = useRef({ position: 0, lessonId: "" });
  const [videoUnavailable, setVideoUnavailable] = useState(false);
  const enrollment = query.data?.data.enrollment; const lessons = query.data?.data.lessons ?? [];
  const requestedLessonId = params.get("lessonId") ?? "";
  const resumeLesson = lessons.find((lesson) => lesson.progress?.lastAccessedAt) ?? lessons.find((lesson) => !lesson.progress?.isComplete) ?? lessons[0];
  const selected =
    (activeLesson ? lessons.find((lesson) => lesson.id === activeLesson) : undefined) ??
    (requestedLessonId ? lessons.find((lesson) => lesson.id === requestedLessonId) : undefined) ??
    resumeLesson;
  const content = useLessonContentQuery({ courseId: query.data?.data.course.id ?? "", lessonId: selected?.id ?? "" }, { skip: !query.data || !selected });
  const loadedLesson = content.data?.data.lesson;
  const protectedAssetId = loadedLesson?.contentData?.type === "video" && loadedLesson.contentData.source === "asset" ? loadedLesson.contentData.assetId : loadedLesson?.contentData?.type === "document" ? loadedLesson.contentData.assetId : "";
  const privateAccess = useStudentMediaAccessQuery({ courseId: query.data?.data.course.id ?? "", lessonId: selected?.id ?? "", assetId: protectedAssetId }, { skip: !query.data || !selected || !protectedAssetId, refetchOnMountOrArgChange: true });
  if (query.isLoading) return <div className="center-state"><span className="spinner" />Opening your course…</div>;
  if (!enrollment || !query.data) return <main className="page-wrap"><div className="notice error">{query.isError ? message(query.error) : "This enrollment is unavailable."}</div><Link to="/learn">Back to learning</Link></main>;
  const course = query.data.data.course; const lesson = loadedLesson;
  const selectLesson = (lessonId: string) => {
    if (!lessons.some((item) => item.id === lessonId)) return;
    lastVideoReport.current = { position: 0, lessonId: "" };
    setVideoUnavailable(false);
    setActiveLesson(lessonId);
    setParams((current) => { const next = new URLSearchParams(current); next.set("lessonId", lessonId); return next; }, { replace: true });
  };
  const renderLessonButton = (item: (typeof lessons)[number], index: number) => <button aria-current={selected?.id === item.id ? "true" : undefined} className={`sidebar-lesson ${selected?.id === item.id ? "selected" : ""}`} key={item.id} onClick={() => selectLesson(item.id)}><span className={`lesson-check ${item.progress?.isComplete ? "done" : ""}`}>{item.progress?.isComplete ? "✓" : String(index + 1).padStart(2, "0")}</span><span><b>{item.title}</b><small>{item.estimatedDurationMinutes} min</small></span></button>;
  const selectedIndex = selected ? lessons.findIndex((item) => item.id === selected.id) : -1;
  const isVideo = lesson?.contentType === "video" || lesson?.contentType === "external_video";
  const videoDuration = lesson?.contentData?.type === "video" ? lesson.contentData.durationSeconds : (lesson?.estimatedDurationMinutes ?? 0) * 60;
  const watchedSeconds = videoResult.data?.data.progress.watchedSeconds ?? selected?.progress?.videoProgress?.watchedSeconds ?? 0;
  const watchThresholdMet = !isVideo || (videoDuration > 0 && watchedSeconds >= Math.ceil(videoDuration * 0.9));
  const filesUnavailable = lesson?.contentData?.type === "document" && (privateAccess.isLoading || privateAccess.isError || !privateAccess.data);
  return <main className="page-wrap learning-page"><Link className="back-link" to="/learn">← My learning</Link><div className="learning-header"><div><div className="eyebrow">LEARNING SPACE</div><h1>{course.title}</h1><Link className="button secondary compact" to={`/learn/${enrollmentId}/assessments`}>Course assessments</Link></div><div className="progress-summary"><b>{enrollment.progress.percent}%</b><span>complete</span><div className="progress-track"><span style={{ width: `${enrollment.progress.percent}%` }} /></div></div></div>{completion.isError ? <div className="notice error">Completion status unavailable. <button className="button quiet compact" onClick={() => void completion.refetch()}>Retry</button></div> : completion.data && <div className="notice"><b>Course completion: {completion.data.data.status.replace("_", " ")}</b>{completion.data.data.status === "pending_approval" && <span> · Awaiting instructor approval.</span>}{completion.data.data.status === "completed" && <span> · Requirements complete. <Link to="/certificates">View certificates</Link></span>}</div>}<div className="learning-layout"><aside className="lesson-sidebar"><div className="eyebrow">COURSE CONTENT</div><h3>{lessons.length} lessons</h3>{(course.sections ?? []).slice().sort((a, b) => a.position - b.position).map((section) => <section className="learning-section" key={section.id}><h4>{section.title}</h4>{lessons.filter((item) => item.sectionId === section.id).map((item, index) => renderLessonButton(item, index))}</section>)}{lessons.filter((item) => !item.sectionId).length > 0 && <section className="learning-section"><h4>Lessons</h4>{lessons.filter((item) => !item.sectionId).map((item, index) => renderLessonButton(item, index))}</section>}</aside><article className="lesson-content">
    {!selected ? <div className="empty-state"><h3>No lessons available yet</h3><p>Your instructor has not published lesson content.</p></div> : content.isError ? <LessonLoadError error={content.error} retry={() => { void content.refetch(); }} /> : content.isLoading || !lesson ? <div className="center-state"><span className="spinner" />Loading lesson…</div> : <><div className="eyebrow">LESSON {String(selected.position + 1).padStart(2, "0")}</div><h2>{lesson.title}</h2><p className="lesson-description">{lesson.description}</p><div className="lesson-prose">
      {lesson.contentData?.type === "text" ? lesson.contentData.blocks.map((block, index) => block.type === "heading" ? <h3 key={index}>{block.text}</h3> : block.type === "paragraph" ? <p key={index}>{block.text}</p> : block.type === "code" ? <pre key={index}><code>{block.code}</code></pre> : block.type === "link" ? <p key={index}><a href={block.url} target="_blank" rel="noopener noreferrer">{block.title} ↗</a></p> : block.type === "bulleted_list" ? <ul key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul> : <ol key={index}>{block.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ol>)
        : lesson.contentType === "text" ? lesson.content?.split("\n").map((paragraph, index) => paragraph.trim() ? <p key={index}>{paragraph}</p> : null)
          : lesson.contentData?.type === "video" ? <>{lesson.contentData.source === "asset" && privateAccess.isLoading && <p role="status">Preparing secure video access…</p>}{lesson.contentData.source === "asset" && privateAccess.isError && <p className="notice error" role="alert">Video access expired or is unavailable. <button className="button quiet compact" onClick={() => void privateAccess.refetch()}>Retry</button></p>}{(lesson.contentData.source === "external" || privateAccess.data) && <><video className="lesson-video" controls preload="metadata" aria-label={lesson.contentData.source === "external" ? lesson.contentData.title : lesson.title} src={lesson.contentData.source === "external" ? lesson.contentData.url : privateAccess.data?.data.grant.url} onError={() => { if (lesson.contentData?.type === "video" && lesson.contentData.source === "asset") void privateAccess.refetch(); else setVideoUnavailable(true); }} onTimeUpdate={(event) => { const position = event.currentTarget.currentTime; if (lastVideoReport.current.lessonId !== lesson.id) lastVideoReport.current = { position: 0, lessonId: lesson.id }; if (position - lastVideoReport.current.position >= 8) { lastVideoReport.current.position = position; void recordVideo({ courseId: course.id, lessonId: lesson.id, positionSeconds: position }); } }} /><p className="muted small">Watched {Math.floor(watchedSeconds)} of {lesson.contentData.durationSeconds} seconds. At least 90% is required to complete this video.</p></>}{videoUnavailable && <p className="notice error" role="alert">This video is unavailable. Try again later or contact your instructor.</p>}</>
            : lesson.contentData?.type === "external_link" ? <><p>{lesson.contentData.description}</p><a href={lesson.contentData.url} target="_blank" rel="noopener noreferrer">{lesson.contentData.title} ↗</a></>
              : lesson.contentData?.type === "document" ? <div className="private-media-document">{privateAccess.isLoading && <p role="status">Preparing secure document access…</p>}{privateAccess.isError && <p className="notice error" role="alert">Document access expired or is unavailable. <button className="button quiet compact" onClick={() => void privateAccess.refetch()}>Retry</button></p>}{privateAccess.data && <><iframe title={lesson.contentData.fileName} src={privateAccess.data.data.grant.url} loading="lazy" /><ProtectedDownloadLink courseId={course.id} lessonId={lesson.id} assetId={lesson.contentData.assetId} fileName={lesson.contentData.fileName} /></>}</div>
                : lesson.contentData?.type === "resource" ? <div className="private-media-resources">{lesson.contentData.files.map((file) => <div key={file.assetId}><b>{file.title}</b>{file.description && <p>{file.description}</p>}<ProtectedDownloadLink courseId={course.id} lessonId={lesson.id} assetId={file.assetId} fileName={file.fileName} /></div>)}</div>
                : lesson.externalUrl ? <a href={lesson.externalUrl} target="_blank" rel="noopener noreferrer">Open lesson resource ↗</a> : lesson.resourceLinks?.map((link) => <p key={link.url}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.title} ↗</a></p>)}</div>
      <div className="lesson-footer"><span className="muted">{selected.progress?.isComplete ? "Lesson completed" : isVideo && !watchThresholdMet ? `Watch at least 90% to complete (${Math.floor(watchedSeconds)} / ${videoDuration} seconds).` : filesUnavailable ? "Private file delivery is not configured." : "Your progress is saved when you complete the lesson."}</span><div className="lesson-navigation"><button className="button quiet" disabled={selectedIndex <= 0} onClick={() => { selectLesson(lessons[selectedIndex - 1]!.id); }}>Previous</button><button className="button primary" disabled={selected.progress?.isComplete || result.isLoading || !watchThresholdMet || Boolean(filesUnavailable)} onClick={() => void complete({ courseId: course.id, lessonId: selected.id })}>{selected.progress?.isComplete ? "✓ Completed" : result.isLoading ? "Saving progress…" : "Mark as complete"}</button><button className="button secondary" disabled={selectedIndex < 0 || selectedIndex >= lessons.length - 1} onClick={() => { selectLesson(lessons[selectedIndex + 1]!.id); }}>Next</button></div></div>{result.isError && <p className="inline-error" role="alert">{message(result.error)}</p>}{videoResult.isError && <p className="inline-error" role="alert">Video playback progress could not be saved.</p>}</>}
  </article></div></main>;
}
