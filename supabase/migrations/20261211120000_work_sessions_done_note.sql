-- Clock out: what got done on each task (Eryk, 11 Dec; optional, typed in the clock-out pop-up).
ALTER TABLE public.work_sessions ADD COLUMN IF NOT EXISTS done_note text;
