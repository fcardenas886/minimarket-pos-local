<?php
require_once __DIR__ . '/includes/header.php';

$pdo = getDB();
$user = currentUser();

// 1. Total Ventas Hoy
$stmtVentasHoy = $pdo->query("
    SELECT COUNT(*) as total_ventas, COALESCE(SUM(MontoTotal), 0) as total_monto 
    FROM ventas 
    WHERE DATE(FechaVenta) = CURRENT_DATE() AND Estado = 'Completada'
");
$statsVentas = $stmtVentasHoy->fetch();

// 2. Productos bajo Stock Mínimo
$stmtLowStock = $pdo->query("
    SELECT COUNT(*) as bajo_stock 
    FROM productos 
    WHERE Stock <= StockMinimo AND Activo = TRUE AND ControlaStock = 1
");
$lowStockCount = $stmtLowStock->fetch()['bajo_stock'];

// 3. Estado del Turno Actual del usuario
$stmtTurno = $pdo->prepare("
    SELECT TurnoID, FechaApertura, MontoApertura, Estado 
    FROM turnos 
    WHERE UsuarioID = :uid AND Estado = 'Abierto' 
    ORDER BY TurnoID DESC LIMIT 1
");
$stmtTurno->execute([':uid' => $user['id']]);
$turnoActivo = $stmtTurno->fetch();

// 4. Últimas Ventas
$stmtUltimas = $pdo->query("
    SELECT v.VentaID, v.FechaVenta, v.TipoDocumento, v.MontoTotal, v.Estado, u.Nombre AS Cajero
    FROM ventas v
    JOIN turnos t ON v.TurnoID = t.TurnoID
    JOIN usuarios u ON t.UsuarioID = u.UsuarioID
    ORDER BY v.VentaID DESC LIMIT 5
");
$ultimasVentas = $stmtUltimas->fetchAll();

// 5. Ventas de los últimos 7 días (los días sin ventas quedan en 0)
$porDia = $pdo->query("
    SELECT DATE(FechaVenta) AS Dia, SUM(MontoTotal) AS Monto, COUNT(*) AS Cantidad
    FROM ventas
    WHERE Estado = 'Completada' AND FechaVenta >= CURRENT_DATE() - INTERVAL 6 DAY
    GROUP BY DATE(FechaVenta)
")->fetchAll(PDO::FETCH_UNIQUE);
$semana = [];
for ($i = 6; $i >= 0; $i--) {
    $t = strtotime("-$i days");
    $f = date('Y-m-d', $t);
    $semana[] = [
        'dia' => ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][(int)date('w', $t)],
        'fecha' => date('d/m', $t),
        'monto' => (int)($porDia[$f]['Monto'] ?? 0),
        'cantidad' => (int)($porDia[$f]['Cantidad'] ?? 0),
    ];
}

// 6. Más vendidos de los últimos 30 días
$masVendidos = $pdo->query("
    SELECT p.ProductoID, p.Nombre, p.Imagen, p.CategoriaID, p.PrecioVenta, SUM(d.Cantidad * d.FactorConversion) AS Vendidos
    FROM detalleventas d
    JOIN ventas v ON v.VentaID = d.VentaID
    JOIN productos p ON p.ProductoID = d.ProductoID
    WHERE v.Estado = 'Completada' AND v.FechaVenta >= CURRENT_DATE() - INTERVAL 30 DAY
    GROUP BY p.ProductoID
    ORDER BY Vendidos DESC LIMIT 5
")->fetchAll();

// 7. Boletas que aún no llegan al SII
$boletas = $pdo->query("
    SELECT COALESCE(SUM(EstadoSii IN ('Pendiente', 'Enviando')), 0) AS EnCola,
           COALESCE(SUM(EstadoSii IN ('Error', 'Revisar')), 0) AS ConProblema
    FROM dte_emitidos WHERE TipoDocumento = 'Boleta'
")->fetch();

include __DIR__ . '/views/index.view.php';
require_once __DIR__ . '/includes/footer.php';
