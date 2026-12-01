-- Las cuentas aliadas también reciben avisos de destacadas y bajadas de precio.
-- Se edita la definición VIVA de cada función; si algún texto no aparece
-- exactamente una vez, se cancela todo sin cambiar nada.
DO $do$
DECLARE
  r record;
  v_oid oid;
  v_def text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.destacar_propiedad_manual(uuid,text,integer)',
     $$WHERE p.role = 'prospectador'$$,
     $$WHERE p.role IN ('prospectador', 'aliado_admin', 'aliado_agente')$$),
    ('public.destacar_propiedad_manual(uuid,text)',
     $$('prospectador', 'prospectador_plus', 'supervisor', 'asesor')$$,
     $$('prospectador', 'prospectador_plus', 'supervisor', 'asesor', 'aliado_admin', 'aliado_agente')$$),
    ('public.notif_bajada_precio()',
     $$('nuevo', 'prospectador', 'prospectador_plus', 'asesor', 'supervisor')$$,
     $$('nuevo', 'prospectador', 'prospectador_plus', 'asesor', 'supervisor', 'aliado_admin', 'aliado_agente')$$),
    ('public.fn_notif_solo_lo_suyo()',
     $$new.tipo in ('nueva_propiedad', 'exclusiva')$$,
     $$new.tipo in ('nueva_propiedad', 'exclusiva', 'destacada', 'bajada_precio')$$)
  ) AS t(funcion, viejo, nuevo)
  LOOP
    v_oid := to_regprocedure(r.funcion);
    IF v_oid IS NULL THEN
      RAISE EXCEPTION 'No existe %', r.funcion;
    END IF;
    v_def := pg_get_functiondef(v_oid);
    IF (length(v_def) - length(replace(v_def, r.viejo, ''))) <> length(r.viejo) THEN
      RAISE EXCEPTION 'No coincide el texto esperado en %', r.funcion;
    END IF;
    EXECUTE replace(v_def, r.viejo, r.nuevo);
  END LOOP;
END
$do$;
