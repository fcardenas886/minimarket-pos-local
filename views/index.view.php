<?php
$hora = (int)date('G');
$saludo = $hora < 6 ? 'Buenas noches' : ($hora < 12 ? 'Buenos días' : ($hora < 20 ? 'Buenas tardes' : 'Buenas noches'));
$meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
$dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
$ventasHoy = (int)$statsVentas['total_ventas'];
$ticketPromedio = $ventasHoy ? (int)round($statsVentas['total_monto'] / $ventasHoy) : 0;
$maxDia = max(1, ...array_column($semana, 'monto'));
$totalSemana = array_sum(array_column($semana, 'monto'));

$accesos = [
    ['caja.php', 'fa-vault', 'Turnos y arqueo', true],
    ['ventas.php', 'fa-receipt', 'Ventas y boletas', true],
    ['productos.php', 'fa-boxes-stacked', 'Productos', $esSupervisorNav],
    ['compras.php', 'fa-truck-ramp-box', 'Recibir compras', $esSupervisorNav && modulo_activo('compras')],
    ['clientes.php', 'fa-users', 'Clientes y fiado', modulo_activo('clientes')],
    ['consulta_precio.php', 'fa-magnifying-glass-dollar', 'Consultar precio', true],
    ['reportes.php', 'fa-chart-line', 'Reportes', $esSupervisorNav],
];
?>
<header class="inicio-cabecera">
  <div>
    <h1><?= $saludo ?>, <?= htmlspecialchars($user['nombre']) ?></h1>
    <p><?= ucfirst($dias[(int)date('w')]) ?> <?= date('j') ?> de <?= $meses[(int)date('n') - 1] ?></p>
  </div>
  <a href="<?= $turnoActivo ? 'pos.php' : 'caja.php' ?>" class="btn btn-primary inicio-vender">
    <i class="fa-solid <?= $turnoActivo ? 'fa-cart-shopping' : 'fa-key' ?>"></i> <?= $turnoActivo ? 'Ir a vender' : 'Abrir caja' ?>
  </a>
</header>

<section class="inicio-resumen">
  <!-- Ventas de hoy y de la semana -->
  <div class="hero-ventas">
    <div class="hero-ventas__hoy">
      <h2>Ventas de hoy</h2>
      <div class="hero-ventas__monto"><?= formatCLP($statsVentas['total_monto']) ?></div>
      <p><?= $ventasHoy ?> <?= $ventasHoy === 1 ? 'venta' : 'ventas' ?> · Ayer: <?= formatCLP($semana[5]['monto']) ?></p>
      <p class="hero-ventas__semana">Últimos 7 días <strong><?= formatCLP($totalSemana) ?></strong></p>
    </div>
    <div class="hero-barras" role="img" aria-label="Ventas por día de los últimos 7 días: <?= htmlspecialchars(implode(', ', array_map(fn($d) => $d['dia'] . ' ' . formatCLP($d['monto']), $semana))) ?>">
      <?php foreach ($semana as $i => $d): ?>
        <div class="hero-barra<?= $i === 6 ? ' es-hoy' : '' ?>" title="<?= $d['dia'] . ' ' . $d['fecha'] . ': ' . formatCLP($d['monto']) . ' en ' . $d['cantidad'] . ($d['cantidad'] === 1 ? ' venta' : ' ventas') ?>">
          <div class="hero-barra__pista"><span style="height: <?= $d['monto'] ? max(4, round($d['monto'] * 100 / $maxDia)) : 0 ?>%"></span></div>
          <small><?= $i === 6 ? 'Hoy' : $d['dia'] ?></small>
        </div>
      <?php endforeach; ?>
    </div>
  </div>

  <!-- Indicadores -->
  <div class="inicio-datos">
    <a href="caja.php" class="dato">
      <span class="dato__icono <?= $turnoActivo ? 'es-ok' : 'es-aviso' ?>"><i class="fa-solid <?= $turnoActivo ? 'fa-cash-register' : 'fa-lock' ?>"></i></span>
      <span class="dato__titulo">Caja</span>
      <strong><?= $turnoActivo ? 'Abierta' : 'Cerrada' ?></strong>
      <small><?= $turnoActivo ? 'Desde las ' . date('H:i', strtotime($turnoActivo['FechaApertura'])) : 'Ábrela para vender' ?></small>
    </a>
    <a href="ventas.php" class="dato">
      <span class="dato__icono"><i class="fa-solid fa-basket-shopping"></i></span>
      <span class="dato__titulo">Ticket promedio</span>
      <strong><?= $ventasHoy ? formatCLP($ticketPromedio) : '—' ?></strong>
      <small>Por venta, hoy</small>
    </a>
    <a href="alertas_stock.php" class="dato">
      <span class="dato__icono <?= $lowStockCount > 0 ? 'es-mal' : 'es-ok' ?>"><i class="fa-solid fa-box-open"></i></span>
      <span class="dato__titulo">Bajo stock</span>
      <strong><?= (int)$lowStockCount ?></strong>
      <small><?= $lowStockCount > 0 ? 'Por reponer' : 'Todo en orden' ?></small>
    </a>
    <?php $cola = (int)$boletas['EnCola']; $prob = (int)$boletas['ConProblema']; ?>
    <a href="ventas.php" class="dato">
      <span class="dato__icono <?= $prob ? 'es-mal' : ($cola ? 'es-aviso' : 'es-ok') ?>"><i class="fa-solid fa-file-invoice"></i></span>
      <span class="dato__titulo">Boletas SII</span>
      <strong><?= $prob ?: $cola ?></strong>
      <small><?= $prob ? 'Con problema, revisar' : ($cola ? 'Esperando envío' : 'Sin pendientes') ?></small>
    </a>
  </div>
</section>

<nav class="inicio-accesos" aria-label="Accesos rápidos">
  <?php foreach ($accesos as [$url, $icono, $texto, $visible]): if (!$visible) continue; ?>
    <a href="<?= $url ?>"><i class="fa-solid <?= $icono ?>"></i><span><?= $texto ?></span></a>
  <?php endforeach; ?>
</nav>

<section class="inicio-listas">
  <div class="table-card">
    <div class="table-header">
      <h2>Últimas ventas</h2>
      <a href="ventas.php" class="enlace">Ver todas</a>
    </div>
    <?php if (empty($ultimasVentas)): ?>
      <p class="lista-vacia">Todavía no hay ventas. Cuando cobres la primera, aparecerá aquí.</p>
    <?php else: ?>
    <div class="tabla-scroll">
      <table class="table">
        <thead><tr><th>Venta</th><th>Fecha</th><th>Documento</th><th>Estado</th><th class="num">Total</th></tr></thead>
        <tbody>
          <?php foreach ($ultimasVentas as $v): ?>
            <tr>
              <td>#<?= $v['VentaID'] ?></td>
              <td><?= date('d/m/Y H:i', strtotime($v['FechaVenta'])) ?></td>
              <td><?= htmlspecialchars($v['TipoDocumento']) ?></td>
              <td><span class="badge <?= $v['Estado'] == 'Completada' ? 'badge-success' : 'badge-danger' ?>"><?= htmlspecialchars($v['Estado']) ?></span></td>
              <td class="num"><strong><?= formatCLP($v['MontoTotal']) ?></strong></td>
            </tr>
          <?php endforeach; ?>
        </tbody>
      </table>
    </div>
    <?php endif; ?>
  </div>

  <div class="table-card">
    <div class="table-header">
      <h2>Más vendidos</h2>
      <span class="nota-suave">Últimos 30 días</span>
    </div>
    <?php if (empty($masVendidos)): ?>
      <p class="lista-vacia">Aún no hay ventas en los últimos 30 días.</p>
    <?php else: ?>
    <ol class="ranking">
      <?php foreach ($masVendidos as $p): ?>
        <li>
          <?= foto_producto_html($p, 'foto-prod--lista') ?>
          <span class="ranking__nombre"><?= htmlspecialchars($p['Nombre']) ?><small><?= formatCLP($p['PrecioVenta']) ?></small></span>
          <span class="ranking__cant"><strong><?= formatCantidad($p['Vendidos']) ?></strong> vend.</span>
        </li>
      <?php endforeach; ?>
    </ol>
    <?php endif; ?>
  </div>
</section>
