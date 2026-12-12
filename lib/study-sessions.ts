import { supabase } from "./supabase";
import { StudyDeadline, StudyMaterial, StudyModule } from "./types";

// One stretch of studying: on a module (a material, a deadline or revision),
// or "Other" with a typed description and no module.
export interface StudySession {
  id: string;
  person: string;
  module_id: string | null; // null for "Other"
  kind: "general" | "material" | "deadline" | "revision" | "practice" | "preparation" | "clarifying" | "other"; // "general" only on early sessions
  note: string | null; // what you were doing, typed (for "Other", or "Something else" in a module)
  material_id: string | null;
  deadline_id: string | null;
  task_id: string | null; // started from a timed task's play button
  started_at: string;
  ended_at: string | null;
  paused_at: string | null; // set while paused
  paused_seconds: number; // time spent paused, not counted as studying
  timer_minutes: number | null; // rings when this much time has passed
  created_at: string;
}

// Fired whenever study data changes outside the Study page's own state
// (e.g. clocking out of Study from the Work clock), so it reloads.
export const STUDY_CHANGED_EVENT = "study-changed";
export function notifyStudyChanged() {
  window.dispatchEvent(new Event(STUDY_CHANGED_EVENT));
}

// A task panel's play button asks the Study clock to start on that task.
export const START_TASK_EVENT = "study-start-task";
export interface StartTaskDetail { taskId: string; title: string; minutes: number; moduleId?: string | null; what?: string | null }
export function startTaskTimer(detail: StartTaskDetail) {
  window.dispatchEvent(new CustomEvent<StartTaskDetail>(START_TASK_EVENT, { detail }));
}

/** Seconds actually studied: start to end (or now), minus time paused. */
export function studiedSeconds(s: Pick<StudySession, "started_at" | "ended_at" | "paused_at" | "paused_seconds">, now = Date.now()) {
  const end = s.ended_at ? new Date(s.ended_at).getTime() : now;
  const pausing = s.paused_at && !s.ended_at ? Math.max(0, now - new Date(s.paused_at).getTime()) : 0;
  return Math.max(0, (end - new Date(s.started_at).getTime() - pausing) / 1000 - (s.paused_seconds ?? 0));
}

/** Pause or resume a running session. */
export async function togglePause(s: StudySession) {
  const update = s.paused_at
    ? { paused_at: null, paused_seconds: (s.paused_seconds ?? 0) + Math.round((Date.now() - new Date(s.paused_at).getTime()) / 1000) }
    : { paused_at: new Date().toISOString() };
  const { error } = await supabase.from("study_sessions").update(update).eq("id", s.id);
  // Say so instead of silently doing nothing (e.g. the pause columns are missing).
  if (error) { console.error("Pause failed:", error); alert(`Couldn't pause: ${error.message}`); return; }
  notifyStudyChanged();
}

/** Adds clocked time to a timed task; once its time limit is reached it's ticked off. */
export async function addTaskTime(taskId: string, seconds: number) {
  const { data } = await supabase.from("tasks").select("time_limit_minutes, time_spent_seconds").eq("id", taskId).maybeSingle();
  if (!data) return;
  const spent = (data.time_spent_seconds ?? 0) + Math.max(0, Math.round(seconds));
  const updates: Record<string, unknown> = { time_spent_seconds: spent };
  if (data.time_limit_minutes && spent >= data.time_limit_minutes * 60) updates.status = "done";
  await supabase.from("tasks").update(updates).eq("id", taskId);
}

/** After a cancelled session: a timed task that ticked itself off goes back if its saved time is short. */
export async function untickIfShort(taskId: string) {
  const { data } = await supabase.from("tasks").select("time_limit_minutes, time_spent_seconds").eq("id", taskId).maybeSingle();
  if (data?.time_limit_minutes && (data.time_spent_seconds ?? 0) < data.time_limit_minutes * 60) {
    await supabase.from("tasks").update({ status: "todo" }).eq("id", taskId);
  }
}

/**
 * Every open study session: the current one first, then the ones switched
 * away from (paused), most recently paused first.
 */
export async function openStudySessionsOf(person: string): Promise<StudySession[]> {
  const { data } = await supabase
    .from("study_sessions")
    .select("*")
    .eq("person", person)
    .is("ended_at", null)
    .order("started_at", { ascending: false });
  const pausedAt = (s: StudySession) => (s.paused_at ? new Date(s.paused_at).getTime() : Infinity);
  return ((data as StudySession[]) ?? []).sort((a, b) => pausedAt(b) - pausedAt(a));
}

/** The current study session, if clocked in. */
export async function openStudySessionOf(person: string): Promise<StudySession | null> {
  return (await openStudySessionsOf(person))[0] ?? null;
}

/** What to switch to: a paused session to pick back up, or a new one. */
export type StudySwitchTarget =
  | { resume: StudySession }
  | { fields: ReturnType<typeof sessionFields>; taskId?: string | null; timerMinutes?: number | null };

/**
 * Pause the current session and resume or start another. The paused one
 * stays open, so its time keeps counting when you switch back.
 */
export async function switchStudySession(current: StudySession, to: StudySwitchTarget): Promise<{ error?: string }> {
  const now = new Date();
  if (!current.paused_at) {
    const { error } = await supabase.from("study_sessions").update({ paused_at: now.toISOString() }).eq("id", current.id);
    if (error) return { error: error.message };
  }
  const { error } = "resume" in to
    ? await supabase.from("study_sessions").update({
        paused_at: null,
        paused_seconds: (to.resume.paused_seconds ?? 0) + (to.resume.paused_at ? Math.round((now.getTime() - new Date(to.resume.paused_at).getTime()) / 1000) : 0),
      }).eq("id", to.resume.id)
    : await supabase.from("study_sessions").insert({
        person: current.person,
        ...to.fields,
        task_id: to.taskId ?? null,
        timer_minutes: to.timerMinutes ?? null,
        started_at: now.toISOString(),
      });
  if (error) {
    // Undo the pause so you're not left with nothing running.
    if (!current.paused_at) await supabase.from("study_sessions").update({ paused_at: null }).eq("id", current.id);
    return { error: error.message };
  }
  notifyStudyChanged();
  return {};
}

/**
 * The session columns for a timed task: its module and "On what" when set,
 * else "Other" with the task's name. "Something else" uses the task's name too.
 */
export function taskSessionFields(task: { title: string; study_module_id?: string | null; study_what?: string | null }) {
  return task.study_module_id
    ? sessionFields(task.study_module_id, task.study_what ?? "revision", task.title)
    : sessionFields(OTHER, "", task.title);
}

/** A timed task's minutes still to go (at least 1). */
export function minutesLeft(task: { time_limit_minutes?: number | null; time_spent_seconds?: number }) {
  return Math.max(1, Math.ceil(((task.time_limit_minutes ?? 0) * 60 - (task.time_spent_seconds ?? 0)) / 60));
}

// The "Other" choice in the module pills (sessions with no module).
export const OTHER = "other";
// The "Task" choice in the module pills: one of today's timed tasks.
export const TASK = "task";
// "Something else" in a module's dropdown: you type what it is.
export const CUSTOM = "custom";

/** "What" choices for a module, as select values: material:<id>, deadline:<id>, revision, practice, custom. */
export function whatOptions(moduleId: string, materials: StudyMaterial[], deadlines: StudyDeadline[], todayIso: string) {
  return {
    materials: materials.filter(m => m.module_id === moduleId && !(m.total && m.current >= m.total)),
    deadlines: deadlines
      .filter(d => d.module_id === moduleId && !d.done && (!d.opens_on || d.opens_on <= todayIso))
      .sort((a, b) => a.cutoff_on.localeCompare(b.cutoff_on)),
  };
}

/** The first "what" choice for a module: its first material, else its next open deadline, else revision. */
export function firstWhat(moduleId: string, materials: StudyMaterial[], deadlines: StudyDeadline[], todayIso: string) {
  const o = whatOptions(moduleId, materials, deadlines, todayIso);
  if (o.materials[0]) return `material:${o.materials[0].id}`;
  if (o.deadlines[0]) return `deadline:${o.deadlines[0].id}`;
  return "revision";
}

/** The session columns for a module + "what" choice, or for "Other" + typed text. */
export function sessionFields(moduleId: string, what: string, otherText: string): Pick<StudySession, "module_id" | "kind" | "material_id" | "deadline_id" | "note"> {
  if (moduleId === OTHER) return { module_id: null, kind: "other", material_id: null, deadline_id: null, note: otherText.trim() };
  if (what.startsWith("material:")) return { module_id: moduleId, kind: "material", material_id: what.slice(9), deadline_id: null, note: null };
  if (what.startsWith("deadline:")) return { module_id: moduleId, kind: "deadline", material_id: null, deadline_id: what.slice(9), note: null };
  if (what === CUSTOM) return { module_id: moduleId, kind: "other", material_id: null, deadline_id: null, note: otherText.trim() };
  if (what === "practice") return { module_id: moduleId, kind: "practice", material_id: null, deadline_id: null, note: null };
  if (what === "preparation") return { module_id: moduleId, kind: "preparation", material_id: null, deadline_id: null, note: null };
  if (what === "clarifying") return { module_id: moduleId, kind: "clarifying", material_id: null, deadline_id: null, note: null };
  return { module_id: moduleId, kind: "revision", material_id: null, deadline_id: null, note: null };
}

/** The form's choices for a saved session: the reverse of sessionFields. */
export function choiceOf(s: Pick<StudySession, "module_id" | "kind" | "material_id" | "deadline_id" | "note">) {
  if (!s.module_id) return { moduleId: OTHER, what: "", otherText: s.note ?? "" };
  if (s.kind === "material" && s.material_id) return { moduleId: s.module_id, what: `material:${s.material_id}`, otherText: "" };
  if (s.kind === "deadline" && s.deadline_id) return { moduleId: s.module_id, what: `deadline:${s.deadline_id}`, otherText: "" };
  if (s.kind === "practice") return { moduleId: s.module_id, what: "practice", otherText: "" };
  if (s.kind === "clarifying") return { moduleId: s.module_id, what: "clarifying", otherText: "" };
  if (s.kind === "other") return { moduleId: s.module_id, what: CUSTOM, otherText: s.note ?? "" };
  return { moduleId: s.module_id, what: "revision", otherText: "" };
}

/** True when the choice needs a typed description and none was given. */
export function missingText(moduleId: string, what: string, otherText: string) {
  return (moduleId === OTHER || what === CUSTOM) && !otherText.trim();
}

/** Short label for a session: "Book A", "TMA 01", "Revision" or "General". */
export function whatLabel(s: Pick<StudySession, "kind" | "material_id" | "deadline_id" | "note">, materials: StudyMaterial[], deadlines: StudyDeadline[]) {
  if (s.kind === "other") return s.note || "Other";
  if (s.kind === "practice") return "Practice questions";
  if (s.kind === "preparation") return "Preparation";
  if (s.kind === "clarifying") return "Clarifying";
  if (s.kind === "material") return materials.find(m => m.id === s.material_id)?.title ?? "Material";
  if (s.kind === "deadline") return deadlines.find(d => d.id === s.deadline_id)?.title ?? "Deadline";
  return s.kind === "revision" ? "Revision" : "General";
}

export function moduleName(id: string | null, modules: StudyModule[]) {
  if (!id) return "Other";
  return modules.find(m => m.id === id)?.name ?? "Study";
}

/** "2h 04m" / "45m". */
export function formatDuration(seconds: number) {
  const mins = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/**
 * Ring until stopped: a bell pattern every 2 seconds, for up to 30 seconds.
 * Returns the function that stops it.
 */
export function startRinging(): () => void {
  playChime();
  const loop = setInterval(playChime, 2000);
  const cap = setTimeout(() => clearInterval(loop), 30000);
  return () => { clearInterval(loop); clearTimeout(cap); };
}

/** One bell pattern: two quick high notes and a lower one. Does nothing if sound isn't allowed. */
export function playChime() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    ([[0, 988], [0.18, 988], [0.42, 784]] as const).forEach(([t, freq]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.5, ctx.currentTime + t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.32);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(ctx.currentTime + t);
      o.stop(ctx.currentTime + t + 0.32);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {
    // sound is optional
  }
}
