-- Lock folders to Eryk and Alex.
--
-- The app does not use folders today; it is kept for resources later.
-- Its "Shared Work Folders" policy had no role, so anyone holding the public
-- anon key could read and change every Reselling folder. "Private Study
-- Folders" only allowed a subset of what the new rule allows, so it goes too.
--
-- After: the same rule as work_sessions, tasks, events and study_topics.
-- Signed in, and the email in the token is Eryk's or Alex's.

DROP POLICY IF EXISTS "Shared Work Folders" ON public.folders;
DROP POLICY IF EXISTS "Private Study Folders" ON public.folders;
CREATE POLICY "Eryk and Alex can manage folders" ON public.folders
  TO authenticated
  USING ((auth.jwt() ->> 'email') = ANY (ARRAY['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com']))
  WITH CHECK ((auth.jwt() ->> 'email') = ANY (ARRAY['erykpawluk@gmail.com', 'alexandra.ap.archive@gmail.com']));
