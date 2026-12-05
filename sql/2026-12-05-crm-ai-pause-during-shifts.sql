-- AI Satış Asistanı: temsilci vardiyasındayken (crm_agent_shifts) asistan susar.
ALTER TABLE public.crm_ai_assistant_settings
  ADD COLUMN IF NOT EXISTS pause_during_shifts boolean NOT NULL DEFAULT true;
