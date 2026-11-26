-- Correo de la contraparte del expediente (opcional), para escribirle rápido desde la ficha, igual que al juzgado.
ALTER TABLE expediente ADD COLUMN IF NOT EXISTS correo_contraparte varchar(255);
