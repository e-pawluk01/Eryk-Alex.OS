-- Study: "Clarifying" as a session type (getting something re-explained,
-- or going through material in a different format).
ALTER TABLE public.study_sessions DROP CONSTRAINT IF EXISTS study_sessions_kind_check;
ALTER TABLE public.study_sessions ADD CONSTRAINT study_sessions_kind_check
  CHECK (kind = ANY (ARRAY['general'::text, 'material'::text, 'deadline'::text, 'revision'::text, 'practice'::text, 'preparation'::text, 'clarifying'::text, 'other'::text]));
