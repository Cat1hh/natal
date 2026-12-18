-- Guarda as imagens da galeria no próprio banco (sem depender do Supabase Storage).
-- image_data: conteúdo do arquivo em base64 (sem o prefixo "data:...;base64,").
-- image_type: content-type original (ex.: image/png), usado para servir o arquivo.
-- image_url passa a ser opcional: rows novas usam image_data; rows antigas mantêm a URL.
BEGIN;
ALTER TABLE public.gallery ADD COLUMN IF NOT EXISTS image_data text;
ALTER TABLE public.gallery ADD COLUMN IF NOT EXISTS image_type text;
ALTER TABLE public.gallery ALTER COLUMN image_url DROP NOT NULL;
NOTIFY pgrst, 'reload schema';
COMMIT;
