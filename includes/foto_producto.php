<?php
/**
 * Fotos de productos: guardar, borrar y mostrar.
 *
 * El navegador ya envía la foto reducida (máx. 600 px, ver views/productos.view.php), porque el
 * PHP del instalador no incluye GD. Aquí solo se comprueba que sea una imagen real y se guarda
 * con un nombre propio: nunca se usa el nombre ni la extensión que manda el usuario.
 */
const FOTO_PRODUCTO_DIR = 'uploads/productos/';
const FOTO_PRODUCTO_MAX = 5 * 1024 * 1024;

/** ¿El formulario trae una foto? Lanza excepción si se intentó subir y falló. */
function foto_producto_subida(?array $file): bool {
    if (!$file || $file['error'] === UPLOAD_ERR_NO_FILE) return false;
    if (in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || $file['size'] > FOTO_PRODUCTO_MAX) {
        throw new Exception('La foto es demasiado pesada (máximo 5 MB).');
    }
    if ($file['error'] !== UPLOAD_ERR_OK) throw new Exception('No se pudo recibir la foto. Inténtalo de nuevo.');
    return true;
}

/** Guarda la foto subida y devuelve su ruta relativa. */
function foto_producto_guardar(array $file): string {
    $info = @getimagesize($file['tmp_name']);
    $ext = [IMAGETYPE_JPEG => 'jpg', IMAGETYPE_PNG => 'png', IMAGETYPE_WEBP => 'webp'][$info[2] ?? 0] ?? null;
    if (!$ext) throw new Exception('El archivo no es una foto válida. Usa JPG, PNG o WebP.');

    $dir = __DIR__ . '/../' . FOTO_PRODUCTO_DIR;
    if (!is_dir($dir) && !@mkdir($dir, 0777, true)) throw new Exception('No se pudo crear la carpeta de fotos.');
    $ruta = FOTO_PRODUCTO_DIR . 'p_' . bin2hex(random_bytes(8)) . '.' . $ext;
    if (!move_uploaded_file($file['tmp_name'], __DIR__ . '/../' . $ruta)) throw new Exception('No se pudo guardar la foto.');
    return $ruta;
}

/** Borra el archivo, solo si es de la carpeta de fotos de productos. */
function foto_producto_borrar(?string $ruta): void {
    if ($ruta && preg_match('#^' . FOTO_PRODUCTO_DIR . 'p_[0-9a-f]{16}\.(jpg|png|webp)$#', $ruta)) {
        @unlink(__DIR__ . '/../' . $ruta);
    }
}

/**
 * HTML de la foto; sin foto, un recuadro con las iniciales y un color según la categoría.
 * Equivale a fotoProducto() de assets/js/ui.js.
 */
function foto_producto_html(array $p, string $clase = ''): string {
    $clase = htmlspecialchars(trim('foto-prod ' . $clase));
    if (!empty($p['Imagen'])) {
        return '<span class="' . $clase . '"><img src="' . htmlspecialchars($p['Imagen']) . '" alt="" loading="lazy"></span>';
    }
    $palabras = preg_split('/[^\p{L}\p{N}]+/u', (string)($p['Nombre'] ?? ''), -1, PREG_SPLIT_NO_EMPTY);
    $ini = implode('', array_map(fn($w) => mb_substr($w, 0, 1), array_slice($palabras, 0, 2)));
    $tono = ((int)($p['CategoriaID'] ?? 0) * 137) % 360;
    return '<span class="' . $clase . ' foto-prod--vacia" style="--tono: ' . $tono . '" aria-hidden="true">'
        . htmlspecialchars(mb_strtoupper($ini)) . '</span>';
}
