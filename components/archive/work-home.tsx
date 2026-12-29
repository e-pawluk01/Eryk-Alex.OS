"use client";

// ARCHIVED (29 Dec 2026): Work's home page before Stock took its place: Upcoming, Week and Today's
// tasks for Eryk and Alex. Nothing opens it. Kept to be reworked; to see it, render <WorkHome> from
// app/page.tsx with that page's tasks, events and handlers.

import { useState } from "react";
import { Task, Event, ContextType } from "@/lib/types";
import { TaskItem } from "@/components/task-item";
import { NewTaskDialog } from "@/components/new-task-dialog";
import { AddTaskButton } from "@/components/add-task-button";
import { WorkUpcoming } from "@/components/work-upcoming";
import { startOfDay, addDays, isSameDay, format } from "date-fns";

const PEOPLE: ContextType[] = ["Eryk", "Alex"];

// Work's Today columns: how many open tasks show before "+ N more".
const TASK_CAP = 6;
const LIST_LINK = "self-start px-4 text-[10px] font-bold uppercase tracking-widest text-muted-foreground hover:text-white transition-colors";

interface WorkHomeProps {
  tasks: Task[];
  events: Event[];
  me: ContextType;
  onSelectTask: (task: Task) => void;
  onSelectEvent: (event: Event) => void;
  onToggleStatus: (id: string, status: "todo" | "done") => void;
  onUpdateTask: (id: string, updates: Partial<Task>) => void;
  onAddTask: (task: Task) => void;
}

export function WorkHome({ tasks, events, me, onSelectTask, onSelectEvent, onToggleStatus, onUpdateTask, onAddTask }: WorkHomeProps) {
  const [selectedDate, setSelectedDate] = useState<Date>(startOfDay(new Date()));
  // Per column: the full list opened ("+ N more") and the Done fold opened.
  const [openLists, setOpenLists] = useState<Record<string, { all?: boolean; done?: boolean }>>({});

  const isWork = (row: { domain?: string | null; context: ContextType }) =>
    PEOPLE.includes(row.context) && (row.domain || "WORK") === "WORK";
  const workTasks = tasks.filter(isWork);
  const workEvents = events.filter(isWork);

  // Pinned tasks first, otherwise in the usual order.
  const selectedDayTasks = workTasks
    .filter(t => t.scheduled_date && isSameDay(new Date(t.scheduled_date), selectedDate))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(startOfDay(new Date()), i));
  const getTaskCountForDate = (date: Date) =>
    workTasks.filter(t => !t.parent_id && t.status !== "done" && t.scheduled_date && isSameDay(new Date(t.scheduled_date), date)).length;

  return (
    <>
      <WorkUpcoming tasks={tasks} events={workEvents} me={me} onSelectTask={onSelectTask} onSelectEvent={onSelectEvent} />

      {/* WEEK SECTION */}
      <section className="flex flex-col gap-4">
        <h2 className="text-sm uppercase tracking-[0.2em] text-muted-foreground border-b border-border pb-2">Week</h2>
        <div className="grid grid-cols-7 gap-2 md:gap-4">
          {weekDays.map((date, i) => {
            const isTodayDate = i === 0;
            const isSelected = isSameDay(date, selectedDate);
            const taskCount = getTaskCountForDate(date);
            return (
              <button 
                key={date.toISOString()} 
                onClick={() => setSelectedDate(date)}
                className={`flex flex-col items-center justify-between p-3 rounded-lg border transition-colors cursor-pointer ${
                  isSelected 
                    ? "bg-white/10 border-white/20" 
                    : isTodayDate 
                      ? "bg-white/5 border-white/10"
                      : "bg-card border-border hover:bg-white/5"
                }`}
              >
                <span className={`text-[10px] uppercase tracking-widest font-semibold ${isSelected || isTodayDate ? "text-white" : "text-muted-foreground"}`}>
                  {isTodayDate ? "Today" : format(date, "EEE")}
                </span>
                <span className={`text-xs mt-1 ${isSelected || isTodayDate ? "text-white/80" : "text-muted-foreground/50"}`}>
                  {format(date, "d")}
                </span>
                
                {/* Text Indicator */}
                <div className="mt-3 flex flex-col gap-1 w-full items-center justify-end h-8">
                  {taskCount > 0 ? (
                    <span className={`text-[10px] font-medium ${isSelected ? "text-white" : "text-primary/70"}`}>{taskCount} task{taskCount > 1 ? 's' : ''}</span>
                  ) : (
                    <span className="text-[10px] text-muted-foreground/50">-</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* TODAY'S TASKS LIST SECTION */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <h2 className="text-sm uppercase tracking-[0.2em] text-muted-foreground">
            {isSameDay(selectedDate, startOfDay(new Date())) ? "Today" : format(selectedDate, "MMM d, yyyy")}
          </h2>
        </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {PEOPLE.map(contextName => {
                const contextTasks = selectedDayTasks.filter(t => t.context === contextName || (t.is_joint && PEOPLE.includes(contextName)));
                // Ticked tasks leave the list for the Done fold; long lists stop at
                // TASK_CAP with a "+ N more" to open the rest.
                const todo = contextTasks.filter(t => t.status !== "done");
                const doneTasks = contextTasks.filter(t => t.status === "done");
                const open = openLists[contextName] ?? {};
                const shown = open.all ? todo : todo.slice(0, TASK_CAP);
                const renderTask = (task: Task) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    onToggleStatus={onToggleStatus}
                    onSelect={() => onSelectTask(task)}
                    onUpdate={onUpdateTask}
                  />
                );
                const toggleOpen = (key: "all" | "done") =>
                  setOpenLists(prev => ({ ...prev, [contextName]: { ...prev[contextName], [key]: !prev[contextName]?.[key] } }));

                return (
                  <div key={contextName} className="flex flex-col gap-4">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs uppercase tracking-widest text-muted-foreground font-semibold">{contextName}</h3>
                      <div className="h-px bg-border flex-1" />
                      <NewTaskDialog 
                        contextName={contextName} 
                        selectedDateString={format(selectedDate, "yyyy-MM-dd")} 
                        onTaskAdded={onAddTask} 
                        domain="WORK"
                        trigger={<AddTaskButton name={contextName} />}
                      />
                    </div>
                    
                    <div className="flex flex-col gap-2">
                      {shown.map(renderTask)}
                    </div>

                    {todo.length > TASK_CAP && (
                      <button type="button" onClick={() => toggleOpen("all")} className={LIST_LINK}>
                        {open.all ? "Show less" : `+ ${todo.length - TASK_CAP} more`}
                      </button>
                    )}

                    {doneTasks.length > 0 && (
                      <>
                        <button type="button" onClick={() => toggleOpen("done")} className={LIST_LINK}>
                          Done · {doneTasks.length}
                        </button>
                        {open.done && (
                          <div className="flex flex-col gap-2">
                            {doneTasks.map(renderTask)}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
          </div>
      </section>
    </>
  );
}
