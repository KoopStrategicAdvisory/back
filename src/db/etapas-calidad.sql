-- La calidad del expediente (demandante/demandado/etc., calidad_usuario) ya
-- existía, pero la plantilla de etapas no distinguía de quién es cada paso:
-- una sola secuencia mezclaba actos de ambas partes. id_calidad_actor es
-- OPCIONAL a propósito — NULL significa "aplica a ambas partes o es del
-- juzgado" (el comportamiento de siempre, sin filtrar nada). Se etiqueta
-- gradualmente, materia por materia, con criterio jurídico real — nunca se
-- adivina en este migración.
ALTER TABLE iter_procesal_plantilla
  ADD COLUMN IF NOT EXISTS id_calidad_actor bigint REFERENCES calidad_usuario(id) ON DELETE SET NULL;

-- Marca si un abogado ya revisó/robusteció la plantilla completa de esa
-- materia (pasos correctos, etiquetados por calidad) o si todavía es la
-- carga original del Excel, pendiente de revisión jurídica. Por defecto
-- todo queda "pendiente" — nadie más que un abogado puede marcar "revisada".
ALTER TABLE tipo_proc_subtipo_proc_tipo_pre
  ADD COLUMN IF NOT EXISTS plantilla_revisada boolean NOT NULL DEFAULT false;

-- Bug preexistente encontrado al construir esta funcionalidad: el repositorio
-- de iter_procesal_plantilla siempre filtró/actualizó por "active" (mismo
-- patrón de borrado lógico que el resto de la app), pero la columna nunca
-- se creó — GET /iter-procesal nunca funcionó (columna inexistente).
ALTER TABLE iter_procesal_plantilla
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
