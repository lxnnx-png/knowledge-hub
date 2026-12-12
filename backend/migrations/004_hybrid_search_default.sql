UPDATE settings
SET data = jsonb_set(data, '{search_mode}', '"hybrid"')
WHERE id = 1 AND data->>'search_mode' IS DISTINCT FROM 'hybrid';
