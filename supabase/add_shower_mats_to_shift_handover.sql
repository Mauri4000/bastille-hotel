-- ============================================================
-- Agregar "Tapetes de ducha" al conteo de ropa doblada por turno
-- Ejecutar una vez en el SQL Editor de Supabase (Bastille)
-- ============================================================

ALTER TABLE shift_handover
  ADD COLUMN IF NOT EXISTS linen_shower_mats integer NOT NULL DEFAULT 0;

-- Verificar
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_name = 'shift_handover'
  AND column_name = 'linen_shower_mats';
