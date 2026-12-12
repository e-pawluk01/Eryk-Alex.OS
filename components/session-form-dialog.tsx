"use client";

import { Select } from "@/components/ui/select";
import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { addDays, format, isSameDay, startOfDay, startOfMonth } from "date-fns";
import { cn } from "@/lib/utils";
import { TimeField } from "./ui/time-field";
import { DatePills } from "./ui/date-pills";
import {
  WORK_TASKS, WorkSession, SessionPiece, taskColor, formatMinutes,
  saveSessionPieces, deleteSession, partnerOf, togetherSessionOf, isStillRunning, pausedSecondsOf,
} from "@/lib/work-sessions";

type Mode = "clockout" | "edit" | "add";

interface SessionFormDialogProps {
  mode: Mode;
  // The running session (clockout) or the one being fixed (edit).
  session?: WorkSession;
  // Who a newly added session belongs to.
  person: string;
  // Starting choices for a new session, carried over from Start Work Session.
  initialTask?: string;
  initialNote?: string;
  initialTogether?: boolean;
  // Clocking out of several tasks in turn: which one this is, e.g. "2 of 3".
  step?: string;
  onClose: () => void;
  onSaved: () => void;
}

interface Part {
  task: string;
  hours: string;   // typed; unused for the first part, which gets the leftover
  minutes: string;
  note: string; // for "Other": what you were doing
  done: string; // clock-out only: what got done (optional)
}

const COPY: Record<Mode, { label: string; question: string; save: string }> = {
  clockout: { label: "Clock Out", question: "Are these hours correct?", save: "Yes, save session" },
  edit: { label: "Edit Session", question: "Fix this session", save: "Save session" },
  add: { label: "Add Missed Session", question: "Log time you forgot to clock", save: "Save session" },
};

const hhmm = (d: Date) => format(d, "HH:mm");
const atTime = (day: Date, time: string) => {
  const [h, m] = time.split(":").map(Number);
  const d = startOfDay(day);
  d.setHours(h, m, 0, 0);
  return d;
};
const partMinutes = (p: Part) => (Number(p.hours) || 0) * 60 + (Number(p.minutes) || 0);

export function SessionFormDialog({ mode, session, person, initialTask, initialNote, initialTogether = false, step, onClose, onSaved }: SessionFormDialogProps) {
  // Original timestamps, so an untouched time keeps its exact seconds.
  const [origStart, origEnd] = useMemo(() => {
    if (mode === "add" || !session) {
      const s = new Date(); s.setHours(10, 0, 0, 0);
      const e = new Date(); e.setHours(12, 0, 0, 0);
      return [s, e];
    }
    const start = new Date(session.started_at);
    const end = mode === "clockout" || !session.ended_at ? new Date() : new Date(session.ended_at);
    return [start, end];
  }, [mode, session]);

  const [day, setDay] = useState(startOfDay(origStart));
  const [start, setStart] = useState(hhmm(origStart));
  const [end, setEnd] = useState(hhmm(origEnd));
  const [parts, setParts] = useState<Part[]>([{ task: session?.task ?? initialTask ?? "Sourcing", hours: "", minutes: "", note: session?.note ?? initialNote ?? "", done: "" }]);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Clocking out: Cancel deletes the running session instead, so no time is saved. Tap twice.
  const [confirmCancel, setConfirmCancel] = useState(false);
  // Time paused on the running session (including a pause still going), taken off the total.
  const origPaused = useMemo(
    () => (mode === "clockout" && session ? Math.round(pausedSecondsOf(session, origEnd.getTime())) : 0),
    [mode, session, origEnd]
  );
  const [pausedH, setPausedH] = useState(String(Math.floor(Math.round(origPaused / 60) / 60)));
  const [pausedM, setPausedM] = useState(String(Math.round(origPaused / 60) % 60));
  const [saveError, setSaveError] = useState<string | null>(null);
  const [together, setTogether] = useState(initialTogether);
  // "Just hours": past work logged by length only, with no start or end.
  const canJustHours = mode !== "clockout";
  const [justHours, setJustHours] = useState(!!session?.no_times && canJustHours);
  const [hoursTyped, setHoursTyped] = useState(session?.no_times ? String(Math.floor((session.duration ?? 0) / 3600)) : "");
  const [minutesTyped, setMinutesTyped] = useState(session?.no_times ? String(Math.floor(((session.duration ?? 0) % 3600) / 60)) : "");
  // Clocking out a joint session: the partner's half, ended alongside.
  const [partnerSession, setPartnerSession] = useState<WorkSession | null>(null);
  const owner = session?.person ?? person;
  const partner = partnerOf(owner);

  useEffect(() => {
    if (mode === "clockout" && session) togetherSessionOf(session).then(setPartnerSession);
  }, [mode, session]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Resolve the typed times into real dates. Untouched times keep their exact
  // original timestamps; an edited end earlier than the start means the
  // session ran past midnight.
  // Just-hours sessions are laid from midnight so they always stay on their day.
  const dayUnchanged = isSameDay(day, origStart);
  const typedSeconds = ((Number(hoursTyped) || 0) * 60 + (Number(minutesTyped) || 0)) * 60;
  const startDate = justHours
    ? startOfDay(day)
    : dayUnchanged && start === hhmm(origStart) ? origStart : atTime(day, start);
  const endDate = justHours
    ? new Date(startDate.getTime() + typedSeconds * 1000)
    : dayUnchanged && end === hhmm(origEnd)
      ? origEnd
      : atTime(end < start ? addDays(day, 1) : day, end);
  const spanSeconds = Math.max(0, Math.round((endDate.getTime() - startDate.getTime()) / 1000));
  const typedPaused = ((Number(pausedH) || 0) * 60 + (Number(pausedM) || 0)) * 60;
  const pausedSeconds = typedPaused === Math.round(origPaused / 60) * 60 ? origPaused : typedPaused;
  const totalSeconds = spanSeconds - pausedSeconds;

  const split = parts.length > 1;
  const extraSeconds = parts.slice(1).reduce((acc, p) => acc + partMinutes(p) * 60, 0);
  const firstSeconds = totalSeconds - extraSeconds;

  let error: string | null = null;
  if (justHours && totalSeconds <= 0) error = "Type how long you worked.";
  else if (justHours && totalSeconds >= 24 * 3600) error = "That's more than a day.";
  else if (spanSeconds <= 0) error = "Start and end can't be the same time.";
  else if (totalSeconds <= 0) error = "Paused is longer than the session.";
  else if (parts.slice(1).some((p) => partMinutes(p) <= 0)) error = "Enter a time for each task.";
  // Old "Other" sessions can be edited without one; new ones need it.
  else if (mode !== "edit" && parts.some((p) => p.task === "Other" && !p.note.trim())) error = "Type what you were doing for Other.";
  else if (split && firstSeconds < 60) error = "That's more time than the session lasted.";

  const updatePart = (i: number, patch: Partial<Part>) =>
    setParts((prev) => prev.map((p, idx) => (idx === i ? { ...p, ...patch } : p)));

  const addPart = () => {
    const used = new Set(parts.map((p) => p.task));
    const next = ["Packing / Shipping", "Listing", "Photography", "Sourcing", ...WORK_TASKS].find((t) => !used.has(t)) ?? "Other";
    const give = Math.max(1, Math.min(60, Math.floor(firstSeconds / 60 / 2)));
    setParts((prev) => [...prev, { task: next, hours: String(Math.floor(give / 60)), minutes: String(give % 60), note: "", done: "" }]);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (error || saving) return;
    setSaving(true);
    setSaveError(null);

    // Lay the pieces back-to-back in the order listed.
    const pieces: SessionPiece[] = [];
    let cursor = startDate;
    // The first piece also holds the paused time, so the pieces still cover start to end.
    parts.forEach((p, i) => {
      const seconds = i === 0 ? firstSeconds + pausedSeconds : partMinutes(p) * 60;
      const pieceEnd = new Date(cursor.getTime() + seconds * 1000);
      pieces.push({
        task: p.task, note: p.note, startedAt: cursor, endedAt: pieceEnd, pausedSeconds: i === 0 ? pausedSeconds : 0,
        // "Other" has no done box (its "What were you doing?" covers it), so nothing is saved there.
        done: mode === "clockout" ? (p.task === "Other" ? "" : p.done) : undefined,
      });
      cursor = pieceEnd;
    });

    // The partner may already have ended this joint session from their side.
    if (mode === "clockout" && session && !(await isStillRunning(session.id))) {
      setSaving(false);
      onSaved();
      return;
    }

    const result = await saveSessionPieces(owner, pieces, mode === "add" ? undefined : session?.id, mode === "add" && together, justHours);
    if (result.error) { setSaving(false); setSaveError(result.error); return; }

    if (partnerSession && (await isStillRunning(partnerSession.id))) {
      const theirs = await saveSessionPieces(partner, pieces, partnerSession.id);
      if (theirs.error) {
        setSaving(false);
        setSaveError(`Your session was saved, but ${partner}'s couldn't be ended: ${theirs.error}`);
        return;
      }
    }
    setSaving(false);
    onSaved();
  };

  const handleCancel = async () => {
    if (!session) return;
    if (!confirmCancel) { setConfirmCancel(true); return; }
    setSaving(true);
    const result = await deleteSession(session.id);
    // A joint session ends for both at clock-out, so it's cancelled for both too.
    if (!result.error && partnerSession) await deleteSession(partnerSession.id);
    setSaving(false);
    if (result.error) { setSaveError(result.error); return; }
    onSaved();
  };

  const handleDelete = async () => {
    if (!session) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setSaving(true);
    const result = await deleteSession(session.id);
    setSaving(false);
    if (result.error) { setSaveError(result.error); return; }
    onSaved();
  };

  const copy = COPY[mode];
  const fieldLabel = "text-[9px] uppercase tracking-widest font-semibold text-white/30";
  const selectClass = "w-full min-w-0 bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white/90 outline-none focus:border-white/30 transition-colors appearance-none";
  const segButton = (on: boolean) => cn(
    "px-2.5 py-1.5 rounded-[5px] text-[9px] font-bold uppercase tracking-widest transition-colors",
    on ? "bg-white/[0.12] text-white" : "text-muted-foreground hover:text-white"
  );
  const numberClass = "w-[42px] bg-black/40 border border-white/10 rounded-lg px-1 py-2.5 text-sm text-center text-white/90 tabular-nums outline-none focus:border-white/30 transition-colors";

  // Portalled to <body>: the timer pill and the analytics view both use
  // blur/transform, which would otherwise trap a fixed overlay inside them.
  return createPortal(
    <div className="fixed inset-0 z-[100] overflow-y-auto">
      <div className="fixed inset-0 bg-black/40 backdrop-blur-md animate-in fade-in duration-300" onClick={onClose} />

      <div className="relative min-h-full flex items-center justify-center p-4 pointer-events-none">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="session-form-question"
          className="pointer-events-auto relative bg-zinc-950/80 backdrop-blur-3xl border border-white/5 rounded-2xl w-full max-w-[400px] shadow-2xl shadow-black/50 animate-in fade-in zoom-in-[0.98] duration-300 slide-in-from-bottom-4"
        >
          <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent rounded-t-2xl" />

          <div className="flex items-center justify-between px-6 pt-5 pb-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-white/40">{copy.label}{step && ` · ${step}`}</span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-full hover:bg-white/10 text-white/40 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSave} className="px-6 pb-6 pt-2 flex flex-col gap-5">
            <div className="flex flex-col gap-3">
              <p id="session-form-question" className="text-[15px] font-medium text-white">{copy.question}</p>
              <div className="text-3xl font-semibold text-white tabular-nums tracking-tight">
                {totalSeconds > 0 ? (totalSeconds < 60 ? "<1m" : formatMinutes(Math.floor(totalSeconds / 60))) : "—"}
              </div>
            </div>

            {mode !== "clockout" && (
              <div className="flex flex-col gap-2">
                <span className={fieldLabel}>Date</span>
                {/* Closed months have a locked report, so sessions stay in this month. */}
                <DatePills value={day} onChange={setDay} earliest={startOfMonth(new Date())} />
              </div>
            )}

            <div className="flex flex-col gap-2">
              {canJustHours && (
                <div role="group" aria-label="How to enter the time" className="self-start inline-flex p-0.5 bg-black/40 border border-white/10 rounded-[7px]">
                  <button type="button" aria-pressed={!justHours} onClick={() => setJustHours(false)} className={segButton(!justHours)}>Start – end</button>
                  <button type="button" aria-pressed={justHours} onClick={() => setJustHours(true)} className={segButton(justHours)}>Just hours</button>
                </div>
              )}
              {justHours ? (
                <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <input
                    inputMode="numeric"
                    aria-label="Hours worked"
                    autoFocus
                    value={hoursTyped}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => setHoursTyped(e.target.value.replace(/\D/g, "").slice(0, 2))}
                    className={cn(numberClass, "w-14")}
                  />
                  h
                  <input
                    inputMode="numeric"
                    aria-label="Minutes worked"
                    value={minutesTyped}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, "").slice(0, 2);
                      setMinutesTyped(v === "" ? "" : String(Math.min(59, Number(v))));
                    }}
                    className={cn(numberClass, "w-14")}
                  />
                  m
                </span>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-2">
                    <label htmlFor="session-start" className={fieldLabel}>Start</label>
                    <TimeField id="session-start" value={start} onChange={setStart} />
                  </div>
                  <div className="flex flex-col gap-2">
                    <label htmlFor="session-end" className={fieldLabel}>End</label>
                    <TimeField id="session-end" value={end} onChange={setEnd} />
                  </div>
                </div>
              )}
            </div>

            {origPaused > 0 && (
              <div className="flex flex-col gap-2">
                <span className={fieldLabel}>Paused</span>
                <span className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                  <input inputMode="numeric" aria-label="Hours paused" value={pausedH} onFocus={(e) => e.target.select()}
                    onChange={(e) => setPausedH(e.target.value.replace(/\D/g, "").slice(0, 2))} className={cn(numberClass, "w-14")} />
                  h
                  <input inputMode="numeric" aria-label="Minutes paused" value={pausedM} onFocus={(e) => e.target.select()}
                    onChange={(e) => { const v = e.target.value.replace(/\D/g, "").slice(0, 2); setPausedM(v === "" ? "" : String(Math.min(59, Number(v)))); }}
                    className={cn(numberClass, "w-14")} />
                  m
                </span>
              </div>
            )}

            <div className="flex flex-col gap-2">
              <span className={fieldLabel}>{split ? "Tasks" : "Task"}</span>
              <div className="flex flex-col gap-2">
                {parts.map((p, i) => (
                  <React.Fragment key={i}>
                  <div
                    className={cn(
                      "grid items-center gap-2.5",
                      split ? "grid-cols-[8px_minmax(0,1fr)_auto_28px]" : "grid-cols-[8px_minmax(0,1fr)]"
                    )}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ background: taskColor(p.task) }} />
                    <Select value={p.task} onChange={(v) => updatePart(i, { task: v })} aria-label={`Task ${i + 1}`} className={selectClass}
                      options={WORK_TASKS.map((t) => ({ value: t, label: t }))} />
                    {split && i === 0 && (
                      <>
                        <span className="text-sm text-white tabular-nums pl-3" title="Gets whatever time is left">
                          {formatMinutes(Math.max(0, Math.floor(firstSeconds / 60)))}
                        </span>
                        <span />
                      </>
                    )}
                    {split && i > 0 && (
                      <>
                        <span className="flex items-center gap-1 text-xs text-muted-foreground">
                          <input
                            inputMode="numeric"
                            aria-label={`Hours on task ${i + 1}`}
                            value={p.hours}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => updatePart(i, { hours: e.target.value.replace(/\D/g, "").slice(0, 2) })}
                            className={numberClass}
                          />
                          h
                          <input
                            inputMode="numeric"
                            aria-label={`Minutes on task ${i + 1}`}
                            value={p.minutes}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => {
                              const v = e.target.value.replace(/\D/g, "").slice(0, 2);
                              updatePart(i, { minutes: v === "" ? "" : String(Math.min(59, Number(v))) });
                            }}
                            className={numberClass}
                          />
                          m
                        </span>
                        <button
                          type="button"
                          onClick={() => setParts((prev) => prev.filter((_, idx) => idx !== i))}
                          aria-label="Remove this task"
                          className="w-7 h-7 grid place-items-center rounded-md text-muted-foreground/50 hover:bg-white/10 hover:text-white transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                  {p.task === "Other" && (
                    <input
                      type="text"
                      value={p.note}
                      onChange={(e) => updatePart(i, { note: e.target.value })}
                      placeholder="What were you doing?"
                      aria-label={`What task ${i + 1} was`}
                      className="ml-[18px] w-[calc(100%-18px)] bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white/90 outline-none focus:border-white/30 placeholder:text-white/25"
                    />
                  )}
                  {mode === "clockout" && p.task !== "Other" && (
                    <textarea
                      value={p.done}
                      onChange={(e) => updatePart(i, { done: e.target.value })}
                      placeholder="What got done?"
                      aria-label={`What got done on task ${i + 1}`}
                      rows={2}
                      className="ml-[18px] w-[calc(100%-18px)] h-16 resize-none bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-[13px] leading-snug text-white/90 outline-none focus:border-white/30 placeholder:text-white/25"
                    />
                  )}
                  </React.Fragment>
                ))}
              </div>

              {split && (
                <>
                  <div className="flex gap-0.5 h-1.5 mt-1">
                    {parts.map((p, i) => {
                      const secs = i === 0 ? Math.max(0, firstSeconds) : partMinutes(p) * 60;
                      return (
                        <i
                          key={i}
                          className="block h-full first:rounded-l-sm last:rounded-r-sm"
                          style={{ flex: secs, background: taskColor(p.task) }}
                        />
                      );
                    })}
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={addPart}
                disabled={firstSeconds < 120}
                className="self-start pt-2 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-white transition-colors disabled:opacity-35 disabled:hover:text-muted-foreground"
              >
                + Add another task
              </button>
            </div>

            {mode === "add" && (
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={together}
                  onChange={(e) => setTogether(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-white"
                />
                <span className="text-sm text-white/90">
                  Together
                  <span className="block text-[11.5px] text-white/40 mt-0.5">{partner} gets this session too</span>
                </span>
              </label>
            )}

            {partnerSession && (
              <p className="text-[11.5px] text-white/45 -mt-1">Together with {partner}: this ends {partner}&apos;s session too.</p>
            )}

            {(error || saveError) && (
              <p className="text-xs text-red-400/80 -mt-1">{saveError ?? error}</p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={!!error || saving}
                className="w-full py-3 bg-white text-black font-bold uppercase tracking-widest text-[10px] rounded-lg hover:bg-white/90 active:scale-[0.98] transition-all disabled:opacity-40"
              >
                {saving ? "Saving..." : copy.save}
              </button>
              {mode === "clockout" && (
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={saving}
                  className="w-full py-2.5 border border-red-400/25 text-red-400/80 font-bold uppercase tracking-widest text-[10px] rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-40"
                >
                  {confirmCancel ? "Tap again to cancel" : "Cancel session"}
                </button>
              )}
              {mode === "edit" && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={saving}
                  className="w-full py-2.5 border border-red-400/25 text-red-400/80 font-bold uppercase tracking-widest text-[10px] rounded-lg hover:bg-red-500/10 transition-colors disabled:opacity-40"
                >
                  {confirmDelete ? "Tap again to delete" : "Delete session"}
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Clock out of every open session, one "are these hours correct?" check each:
 * the current task first, then any you switched away from.
 */
export function WorkClockOut({ sessions, person, onClose, onSaved }: {
  sessions: WorkSession[];
  person: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Fixed at the start: each save refetches the open sessions behind this.
  const [queue] = useState(sessions);
  const [index, setIndex] = useState(0);
  const session = queue[index];
  if (!session) return null;
  return (
    <SessionFormDialog
      key={session.id}
      mode="clockout"
      session={session}
      person={person}
      step={queue.length > 1 ? `${index + 1} of ${queue.length}` : undefined}
      onClose={onClose}
      onSaved={() => (index + 1 < queue.length ? setIndex(index + 1) : onSaved())}
    />
  );
}
