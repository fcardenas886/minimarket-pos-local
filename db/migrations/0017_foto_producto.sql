-- Migración 0017: Foto del producto (ruta relativa dentro de uploads/productos/)
ALTER TABLE productos ADD COLUMN Imagen VARCHAR(255) NULL DEFAULT NULL AFTER Descripcion;
