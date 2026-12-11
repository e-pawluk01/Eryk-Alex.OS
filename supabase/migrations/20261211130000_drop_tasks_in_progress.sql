-- Kanban removed (Eryk, 11 Dec): its In progress column is no longer used.
ALTER TABLE public.tasks DROP COLUMN IF EXISTS in_progress;
