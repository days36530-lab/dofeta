CREATE TABLE IF NOT EXISTS public.dofeta_survey_stats (
  survey_date date NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('roles', 'organizations', 'industries', 'goals', 'experience')),
  value text NOT NULL,
  response_count bigint NOT NULL CHECK (response_count > 0),
  PRIMARY KEY (survey_date, dimension, value)
);

ALTER TABLE public.dofeta_survey_stats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dofeta_survey_stats FROM anon, authenticated;
GRANT ALL ON TABLE public.dofeta_survey_stats TO service_role;
