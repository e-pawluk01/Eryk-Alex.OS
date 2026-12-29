import { Plus } from "lucide-react";

/** The round + at the end of a task list's name line (Work and Study alike). */
export function AddTaskButton({ name }: { name: string }) {
  return (
    <div title={`Add to ${name}`} className="w-8 h-8 rounded-full border border-dashed border-white/10 hover:border-white/30 hover:bg-white/5 text-white/40 hover:text-white transition-all flex items-center justify-center shrink-0">
      <Plus className="w-4 h-4" />
    </div>
  );
}
