-- CUENTAS DE INMOBILIARIA ALIADA · Retro de una cita (citas-aliado.tsx).
--
-- citas_aliado ya tiene `notas` (lo que el agente anota AL AGENDAR: qué
-- busca, referencias, etc.). Falta un lugar para lo que anota DESPUÉS de
-- que la cita pasó: cómo estuvo, qué dijo el cliente, siguiente paso. Una
-- columna nueva y editable en cualquier momento — nada del wizard de 5
-- pasos que usa RetroCitaWizard para citas_coordinacion (ese es de nuestro
-- equipo, con campos que no le tocan a un aliado).
ALTER TABLE public.citas_aliado
  ADD COLUMN IF NOT EXISTS retro text;

COMMENT ON COLUMN public.citas_aliado.retro IS
  'Retroalimentación libre que el responsable escribe después de la cita. Editable en cualquier momento, sin flujo de wizard.';

SELECT pg_notify('pgrst', 'reload schema');

-- REVERTIR
--   alter table public.citas_aliado drop column retro;
