CREATE OR REPLACE FUNCTION public.learnsphere_join_text_array(input_values TEXT[], separator TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
DECLARE
    input_value TEXT;
    joined_values TEXT := '';
    has_value BOOLEAN := FALSE;
BEGIN
    IF input_values IS NULL OR separator IS NULL THEN
        RETURN NULL;
    END IF;

    FOREACH input_value IN ARRAY input_values
    LOOP
        IF input_value IS NOT NULL THEN
            IF has_value THEN
                joined_values := joined_values || separator;
            END IF;
            joined_values := joined_values || input_value;
            has_value := TRUE;
        END IF;
    END LOOP;

    RETURN joined_values;
END;
$function$;
