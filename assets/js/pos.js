// Lógica del Punto de Venta (POS) en JavaScript Vanilla con Modal Avanzado FormPagoPOS
let cart = [];
let productosCache = [];
let metodoSeleccionadoModal = 'Efectivo';
let valeAplicado = null; // { codigo, disponible }
let cotizacionActiva = null; // CotizacionID si la venta actual salió de una cotización
let mesaPedidoActivo = null; // { id, mesa } si se está cobrando la cuenta de una mesa (módulo Mesas)
let propinaModo = '0';       // '0' | 'sugerida' | 'otro' (propina voluntaria, si está activa)

// ---------------------------------------------------------------- Propina voluntaria
// No forma parte de la venta: la boleta y el total de la venta no cambian; el cliente
// paga venta + propina, y la propina se guarda aparte para el cierre de caja.
function getPropinaBase() {
  const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
  return Math.max(0, getCartSubtotal() - descGlobal);
}
function getPropina() {
  if (!window.PROPINA_ACTIVA) return 0;
  if (['Credito', 'Puntos'].includes(metodoSeleccionadoModal)) return 0;
  if (propinaModo === 'sugerida') return Math.round(getPropinaBase() * (window.PROPINA_PORCENTAJE || 10) / 100 / 10) * 10;
  if (propinaModo === 'otro') return Math.max(0, parseInt(document.getElementById('propinaOtroInput')?.value) || 0);
  return 0;
}
function getRedondeoEfectivo(monto) {
  if (!window.REDONDEO_LEY_ACTIVO || metodoSeleccionadoModal !== 'Efectivo') return 0;
  const unidad = monto % 10;
  if (unidad >= 1 && unidad <= 5) return -unidad;
  if (unidad >= 6 && unidad <= 9) return 10 - unidad;
  return 0;
}
function setPropinaModo(modo) {
  propinaModo = modo;
  const otro = document.getElementById('propinaOtroInput');
  if (otro && modo !== 'otro') otro.value = '';
  if (['Credito', 'Puntos'].includes(metodoSeleccionadoModal) && modo !== '0') {
    toast('La propina no se puede dejar a crédito ni con puntos.', 'warn');
    propinaModo = '0';
  }
  actualizarTotalesPago();
  const montoInput = document.getElementById('montoRecibidoModal');
  const baseCobro = getCartTotal() + getPropina();
  if (montoInput) montoInput.value = baseCobro + getRedondeoEfectivo(baseCobro);
  calcularVueltoModal();
}
function actualizarTotalesPago() {
  const total = getCartTotal();
  const propina = getPropina();
  const baseCobro = total + propina;
  const redondeo = getRedondeoEfectivo(baseCobro);
  const totalFinal = baseCobro + redondeo;

  document.getElementById('modalMontoTotal').textContent = `$${formatNumber(totalFinal)}`;
  const desglose = document.getElementById('modalDesglosePropina');
  if (desglose) {
    desglose.style.display = propina > 0 ? 'block' : 'none';
    desglose.textContent = `Venta $${formatNumber(total)} + propina $${formatNumber(propina)}`;
  }
  const desgloseRed = document.getElementById('modalDesgloseRedondeo');
  if (desgloseRed) {
    if (redondeo !== 0) {
      desgloseRed.style.display = 'block';
      const difStr = redondeo > 0 ? `+$${redondeo}` : `-$${Math.abs(redondeo)}`;
      desgloseRed.textContent = `Ley de Redondeo (efectivo): ${difStr}`;
    } else {
      desgloseRed.style.display = 'none';
    }
  }
  document.querySelectorAll('.btn-propina').forEach(b => {
    const activo = b.dataset.modo === propinaModo;
    b.classList.toggle('btn-primary', activo);
    b.classList.toggle('btn-secondary', !activo);
  });
  const sug = document.getElementById('btnPropinaSugerida');
  if (sug) {
    const monto = Math.round(getPropinaBase() * (window.PROPINA_PORCENTAJE || 10) / 100 / 10) * 10;
    sug.textContent = `${window.PROPINA_PORCENTAJE}% sugerida ($${formatNumber(monto)})`;
  }
  const otro = document.getElementById('propinaOtroInput');
  if (otro) otro.style.borderColor = propinaModo === 'otro' ? 'var(--primary)' : '';
}

function playBeep() {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(800, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.1, audioCtx.currentTime);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.08);
  } catch (e) {}
}

let modoDescuento = 'monto'; // 'monto' | 'porc'
let supervisorPassAutorizadoDescuento = null;

async function pedirAutorizacionSupervisor(accion, detalle = '') {
  if (window.CURRENT_USER_ROL === 'Administrador' || window.CURRENT_USER_ROL === 'Supervisor') {
    return { autorizado: true, supervisor_pass: null, supervisor_nombre: window.CURRENT_USER_NAME || 'Supervisor' };
  }
  // Plan local sin clave de supervisor: el cajero no puede pasar el límite de descuento.
  if (window.MODULO_SUPERVISOR === false) {
    if (accion === 'descuento_excedido') {
      toast('El descuento supera el máximo permitido para cajeros. Solo un administrador puede aplicarlo.', 'warn');
      return { autorizado: false };
    }
    return { autorizado: true, supervisor_pass: null, supervisor_nombre: window.CURRENT_USER_NAME || '' };
  }

  let promptMsg = 'Se requiere la clave de un Supervisor o Administrador para continuar.';
  let promptTitle = '🛡️ Autorización de Supervisor';
  let isDanger = false;

  if (accion === 'cancelar_venta_proceso') {
    promptTitle = '🛡️ Autorizar Cancelar Venta';
    promptMsg = 'Se requiere clave de Supervisor para vaciar el carrito y cancelar la venta en proceso.';
    isDanger = true;
  } else if (accion === 'eliminar_item_carrito') {
    promptTitle = '🛡️ Autorizar Eliminar Producto';
    promptMsg = `Se requiere clave de Supervisor para quitar "${detalle}" de la venta.`;
    isDanger = true;
  } else if (accion === 'descuento_excedido') {
    const maxPct = window.CONFIG_SUPERVISION?.POS_DESCUENTO_MAX_PORC ?? 5;
    promptTitle = '🛡️ Autorizar Descuento Especial';
    promptMsg = `El descuento aplicado supera el límite permitido sin supervisión (${maxPct}%). Ingresa la clave de un Supervisor para autorizar:`;
  }

  const pass = await supervisorPromptDialog({
    title: promptTitle,
    message: promptMsg,
    danger: isDanger
  });

  if (!pass) {
    return { autorizado: false };
  }

  try {
    const res = await fetch('api/autorizar_supervisor.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.CSRF_TOKEN || ''
      },
      body: JSON.stringify({
        password: pass,
        accion: accion,
        detalle: detalle
      })
    });
    
    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      toast('Error al comunicarse con el servidor.', 'error');
      return { autorizado: false };
    }

    if (!data.success) {
      toast(data.error || 'Clave de supervisor incorrecta.', 'error');
      return { autorizado: false };
    }

    toast(`Autorizado por ${data.supervisor_nombre}`, 'success');
    return { autorizado: true, supervisor_pass: pass, supervisor_nombre: data.supervisor_nombre };
  } catch (e) {
    toast('Error al verificar supervisor: ' + e.message, 'error');
    return { autorizado: false };
  }
}

async function validarSupervisorDescuentoInline() {
  const input = document.getElementById('inputPassSupervisorInline');
  const pass = input ? input.value.trim() : '';
  if (!pass) {
    toast('Ingresa la clave de supervisor para autorizar el descuento.', 'warn');
    if (input) input.focus();
    return false;
  }

  const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
  const subtotalBruto = cart.reduce((s, i) => s + (i.cantidad * i.PrecioVenta), 0);
  const pctEfectivo = subtotalBruto > 0 ? (descGlobal / subtotalBruto) * 100 : 0;
  const detalle = `Descuento de $${formatNumber(descGlobal)} (${pctEfectivo.toFixed(1)}%)`;

  const btn = document.getElementById('btnAuthSupervisorInline');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i>`;
  }

  try {
    const res = await fetch('api/autorizar_supervisor.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.CSRF_TOKEN || ''
      },
      body: JSON.stringify({
        password: pass,
        accion: 'descuento_excedido',
        detalle: detalle
      })
    });

    let data;
    try {
      data = await res.json();
    } catch (parseErr) {
      toast('Error al comunicarse con el servidor.', 'error');
      return false;
    }

    if (!data.success) {
      toast(data.error || 'Clave de supervisor incorrecta.', 'error');
      if (input) {
        input.value = '';
        input.focus();
      }
      return false;
    }

    supervisorPassAutorizadoDescuento = pass;
    toast(`Autorizado correctamente por ${data.supervisor_nombre}`, 'success');

    const boxInline = document.getElementById('boxSupervisorAuthInline');
    const boxOk = document.getElementById('boxSupervisorAuthOk');
    const txtOk = document.getElementById('txtSupervisorAuthOk');
    if (boxInline) boxInline.style.display = 'none';
    if (boxOk) {
      boxOk.style.display = 'flex';
      if (txtOk) txtOk.textContent = `Autorizado por ${data.supervisor_nombre}`;
    }

    return true;
  } catch (e) {
    toast('Error al verificar supervisor: ' + e.message, 'error');
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `<i class="fa-solid fa-key"></i> Autorizar`;
    }
  }
}

function setModoDescuento(modo) {
  modoDescuento = modo;
  const btnMonto = document.getElementById('btnDescModoMonto');
  const btnPorc = document.getElementById('btnDescModoPorc');
  const suffix = document.getElementById('descInputSuffix');
  const input = document.getElementById('descuentoInput');

  if (modo === 'porc') {
    if (btnMonto) btnMonto.classList.remove('active', 'btn-primary');
    if (btnPorc) btnPorc.classList.add('active', 'btn-primary');
    if (suffix) suffix.textContent = '%';
    if (input) {
      input.placeholder = '0';
      input.max = '100';
    }
  } else {
    if (btnPorc) btnPorc.classList.remove('active', 'btn-primary');
    if (btnMonto) btnMonto.classList.add('active', 'btn-primary');
    if (suffix) suffix.textContent = '$';
    if (input) {
      input.placeholder = '0';
      input.removeAttribute('max');
    }
  }
  onDescuentoInputChange();
}

function onDescuentoInputChange() {
  const input = document.getElementById('descuentoInput');
  const hidden = document.getElementById('descuentoGlobal');
  const rawVal = input ? parseFloat(input.value) : 0;
  const subtotal = getCartSubtotal();
  let descPesos = 0;
  let pctEfectivo = 0;

  if (modoDescuento === 'porc') {
    const pct = Math.min(100, Math.max(0, isNaN(rawVal) ? 0 : rawVal));
    pctEfectivo = pct;
    descPesos = Math.round(subtotal * (pct / 100));
  } else {
    descPesos = Math.min(subtotal, Math.max(0, isNaN(rawVal) ? 0 : Math.round(rawVal)));
    pctEfectivo = subtotal > 0 ? (descPesos / subtotal) * 100 : 0;
  }

  const prevDesc = parseInt(hidden ? hidden.value : 0) || 0;
  if (hidden) hidden.value = descPesos;

  // Si el monto de descuento cambió, invalidar autorización previa
  if (prevDesc !== descPesos) {
    supervisorPassAutorizadoDescuento = null;
    const boxInline = document.getElementById('boxSupervisorAuthInline');
    const boxOk = document.getElementById('boxSupervisorAuthOk');
    const passInput = document.getElementById('inputPassSupervisorInline');
    if (boxInline) boxInline.style.display = 'flex';
    if (boxOk) boxOk.style.display = 'none';
    if (passInput) passInput.value = '';
  }

  // Evaluar si requiere autorización de supervisor
  const maxPorc = parseFloat(window.CONFIG_SUPERVISION?.POS_DESCUENTO_MAX_PORC ?? 5);
  const avisoEl = document.getElementById('descuentoAvisoSupervisor');
  const lblMaxEl = document.getElementById('lblDescMaxPorc');
  if (lblMaxEl) lblMaxEl.textContent = `${maxPorc}%`;

  if (window.CURRENT_USER_ROL === 'Cajero' && descPesos > 0 && (pctEfectivo > maxPorc || maxPorc === 0)) {
    if (avisoEl) avisoEl.style.display = 'flex';
  } else {
    if (avisoEl) avisoEl.style.display = 'none';
  }

  renderCart();
}

function resetDescuento() {
  const input = document.getElementById('descuentoInput');
  const hidden = document.getElementById('descuentoGlobal');
  const avisoEl = document.getElementById('descuentoAvisoSupervisor');
  if (input) input.value = '';
  if (hidden) hidden.value = '0';
  if (avisoEl) avisoEl.style.display = 'none';

  supervisorPassAutorizadoDescuento = null;
  const passInline = document.getElementById('inputPassSupervisorInline');
  if (passInline) passInline.value = '';
  const boxInline = document.getElementById('boxSupervisorAuthInline');
  const boxOk = document.getElementById('boxSupervisorAuthOk');
  if (boxInline) boxInline.style.display = 'flex';
  if (boxOk) boxOk.style.display = 'none';
}

// --- Control de Layout de Pantalla POS (Supermercado / Táctil / Clásico) ---
let modoPosLayout = window.POS_LAYOUT_MODO || 'supermercado'; // 'supermercado' | 'tactil' | 'clasico'
let filtroCatalogoActual = 'mas_vendidos'; // 'mas_vendidos' | 'ofertas' | 'todos' | 'categoria'
let categoriaFiltroActual = 0;
let categoriaTactilActual = 0;
let disenoGridActual = 'estandar';

function setModoPosLayout(modo) {
  modoPosLayout = modo;
  const container = document.getElementById('posContainer');
  if (container) {
    container.classList.remove('pos-mode--supermercado', 'pos-mode--tactil', 'pos-mode--clasico');
    container.classList.add(`pos-mode--${modo}`);
  }

  if (modo === 'tactil') {
    cambiarDisenoGrid('tactil');
    cargarProductos('');
  } else if (modo === 'clasico') {
    let savedGrid = 'estandar';
    try { savedGrid = localStorage.getItem('pos_diseno_grid') || 'estandar'; } catch(e) {}
    cambiarDisenoGrid(savedGrid === 'tactil' ? 'estandar' : savedGrid);
    cargarProductos('');
  }

  setTimeout(() => {
    if (modo === 'supermercado') {
      const superInput = document.getElementById('posSearchSuper');
      if (superInput) superInput.focus();
    } else {
      const normalInput = document.getElementById('posSearch');
      if (normalInput) normalInput.focus();
    }
  }, 100);

  renderCart();
}

function setFiltroCatalogo(tipo, btn) {
  filtroCatalogoActual = tipo;
  categoriaFiltroActual = 0;

  const chips = [
    { id: 'btnFiltroMasVendidos', tipo: 'mas_vendidos' },
    { id: 'btnFiltroOfertas', tipo: 'ofertas' },
    { id: 'btnFiltroTodos', tipo: 'todos' }
  ];
  chips.forEach(c => {
    const el = document.getElementById(c.id);
    if (el) {
      if (c.tipo === tipo) el.classList.add('active');
      else el.classList.remove('active');
    }
  });

  const selectCat = document.getElementById('selectFiltroCategoria');
  if (selectCat) selectCat.value = '0';

  const searchInput = document.getElementById('posSearch');
  if (searchInput) searchInput.value = '';

  cargarProductos('');
}

function setFiltroCatalogoCategoria(catId) {
  catId = parseInt(catId) || 0;
  if (catId > 0) {
    filtroCatalogoActual = 'categoria';
    categoriaFiltroActual = catId;
    ['btnFiltroMasVendidos', 'btnFiltroOfertas', 'btnFiltroTodos'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('active');
    });
  } else {
    const btn = document.getElementById('btnFiltroMasVendidos');
    setFiltroCatalogo('mas_vendidos', btn);
    return;
  }

  const searchInput = document.getElementById('posSearch');
  if (searchInput) searchInput.value = '';

  cargarProductos('');
}

function setCategoriaTactil(catId, btn) {
  categoriaTactilActual = parseInt(catId) || 0;
  const container = document.getElementById('posTactilCategories');
  if (container) {
    const pills = container.querySelectorAll('.tactil-cat-pill');
    pills.forEach(p => p.classList.remove('active'));
    if (btn) btn.classList.add('active');
  }

  const searchInput = document.getElementById('posSearch');
  if (searchInput) searchInput.value = '';

  cargarProductos('');
}

async function procesarEntradaCodigo(inputEl) {
  if (!inputEl) return;
  const code = inputEl.value.trim();
  if (!code) return;

  const prefijoIndiv = window.BALANZA_PREFIJO_INDIVIDUAL || '20';
  const tipoEan = window.BALANZA_TIPO_EAN || 'plu_peso';

  // Si cumple con el estándar EAN-13 de balanza individual
  if (code.length === 13 && code.startsWith(prefijoIndiv)) {
    const plu = code.substring(2, 6);
    const cantidadBruta = parseInt(code.substring(6, 11)) || 0;

    try {
      const res = await fetch(`api/buscar_producto.php?q=${encodeURIComponent(plu)}`);
      const data = await res.json();

      if (data.success && data.productos.length > 0) {
        const match = data.productos.find(p => p.CodigoPLU === plu) || data.productos[0];
        
        let cantidadFinal = 1;
        if (tipoEan === 'plu_peso') {
          cantidadFinal = cantidadBruta / 1000;
        } else {
          const precioVenta = parseInt(match.PrecioVenta) || 1;
          cantidadFinal = Math.round((cantidadBruta / precioVenta) * 1000) / 1000;
        }

        agregarAlCarrito(match, cantidadFinal);
        inputEl.value = '';
        if (modoPosLayout !== 'supermercado') cargarProductos('');
      } else {
        toast(`Producto con PLU de balanza #${plu} no encontrado.`, 'error');
      }
    } catch (e) {
      toast('Error al consultar balanza.', 'error');
    }
  } else {
    // Flujo de código de barra normal
    try {
      const res = await fetch(`api/buscar_producto.php?q=${encodeURIComponent(code)}`);
      const data = await res.json();

      if (data.success && data.productos.length > 0) {
        const match = data.productos.find(p => p.CodigoBarras === code || p.CodigoAltMatch === code) || data.productos[0];

        // Si calzó específicamente con un código alternativo que define factor de pack o precio propio
        if (match.CodigoAltMatch === code) {
          const factor = parseFloat(match.AltCantidad || 1);
          let precioPack = null;
          let esPromoPack = false;

          // Regla 1: Precio fijo explícito en el código alternativo
          if (match.AltPrecioVenta !== null && match.AltPrecioVenta !== undefined && parseInt(match.AltPrecioVenta) > 0) {
            precioPack = parseInt(match.AltPrecioVenta);
          }
          // Regla 2: Heredar automáticamente el precio de la promoción activa si el precio está vacío
          else if (match.PromoTipo === 'MULTIBUY' && parseFloat(match.PromoCantMin) > 0) {
            const cantMin = parseFloat(match.PromoCantMin);
            const precioOf = parseInt(match.PromoPrecioOf);
            if (factor >= cantMin && factor % cantMin === 0) {
              precioPack = Math.round((factor / cantMin) * precioOf);
              esPromoPack = true;
            }
          } else if (match.PromoTipo === 'DESCUENTO_UNIT' && parseFloat(match.PromoDescPorc) > 0) {
            const descUnit = Math.round(parseInt(match.PrecioVenta) * (parseFloat(match.PromoDescPorc) / 100));
            precioPack = Math.round((parseInt(match.PrecioVenta) - descUnit) * factor);
            esPromoPack = true;
          }

          // Regla 3: Si no hay precio fijo ni promoción para esa cantidad, multiplicar precio base * factor
          if (precioPack === null) {
            precioPack = Math.round(parseInt(match.PrecioVenta) * factor);
          }

          const descPack = match.AltDescripcion ? match.AltDescripcion : (factor > 1 ? `Pack x${factor}` : '');

          agregarAlCarrito(match, 1, factor, precioPack, descPack, esPromoPack);
        } else {
          agregarAlCarrito(match);
        }

        inputEl.value = '';
        if (modoPosLayout !== 'supermercado') cargarProductos('');
      } else {
        toast(`Producto "${code}" no encontrado`, 'error');
      }
    } catch (e) {
      toast('Error al consultar producto.', 'error');
    }
  }

  inputEl.focus();
}

async function vaciarCarritoPos() {
  if (cart.length === 0) return;
  const reqSup = (window.CONFIG_SUPERVISION?.POS_REQ_SUPERVISOR_CANCELAR ?? 'SI') === 'SI';
  if (window.CURRENT_USER_ROL === 'Cajero' && reqSup) {
    const auth = await pedirAutorizacionSupervisor('cancelar_venta_proceso', `${cart.length} productos en el carrito`);
    if (!auth.autorizado) return;
  } else {
    const ok = await confirmDialog({
      title: 'Cancelar venta en proceso',
      message: '¿Seguro que quieres quitar todos los productos del carrito y cancelar la venta?',
      confirmText: 'Vaciar',
      danger: true,
    });
    if (!ok) return;
  }
  cart = [];
  cotizacionActiva = null;
  mesaPedidoActivo = null;
  window.actualizarBannerMesa?.();
  resetDescuento();
  renderCart();
  toast('Venta en proceso cancelada y carrito vaciado.', 'info');
}

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('posSearch');
  const superSearchInput = document.getElementById('posSearchSuper');

  let debounceTimer;
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        cargarProductos(e.target.value.trim());
      }, 250);
    });

    searchInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        await procesarEntradaCodigo(searchInput);
      }
    });
  }

  if (superSearchInput) {
    superSearchInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        await procesarEntradaCodigo(superSearchInput);
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    // Bloquear terminal con Alt + L o tecla F9
    if ((e.altKey && (e.key === 'l' || e.key === 'L')) || e.key === 'F9') {
      e.preventDefault();
      bloquearCaja();
      return;
    }

    if (e.key === 'F12') {
      // Si la caja está bloqueada, no abrir cobro
      if (sessionStorage.getItem('pos_locked') === '1') return;
      e.preventDefault();
      abrirModalPago();
    }
  });

  // Si se llegó con ?cotizacion=ID, cargar esa cotización en el carrito
  if (window.COTIZACION_PRELOAD) {
    cargarCotizacion(window.COTIZACION_PRELOAD);
  }

  // Inicializar modo de layout POS configurado desde la base de datos (Configuraciones)
  setModoPosLayout(window.POS_LAYOUT_MODO || 'supermercado');

  // Si la caja estaba bloqueada antes de refrescar, restaurar el bloqueo
  if (sessionStorage.getItem('pos_locked') === '1') {
    bloquearCaja();
  }
});

function cambiarDisenoGrid(modo) {
  disenoGridActual = modo;
  const grid = document.getElementById('productGrid');
  if (grid) {
    grid.classList.remove('product-grid--tactil', 'product-grid--compacto');
    if (modo === 'tactil') grid.classList.add('product-grid--tactil');
    if (modo === 'compacto') grid.classList.add('product-grid--compacto');
  }

  // Actualizar botones activos de densidad
  const btns = {
    estandar: document.getElementById('btnGridEstandar'),
    compacto: document.getElementById('btnGridCompacto')
  };
  Object.keys(btns).forEach(k => {
    if (btns[k]) {
      if (k === modo) {
        btns[k].classList.add('active', 'btn-primary');
        btns[k].classList.remove('btn-secondary');
      } else {
        btns[k].classList.remove('active', 'btn-primary');
        btns[k].classList.add('btn-secondary');
      }
    }
  });

  try { localStorage.setItem('pos_diseno_grid', modo); } catch(e) {}
  renderProductosGrid();
}

function renderProductosGrid() {
  const grid = document.getElementById('productGrid');
  if (!grid || !productosCache) return;

  if (productosCache.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 2rem;">No se encontraron productos.</div>`;
    return;
  }

  const formatStockLabel = (p, prefix = '', suffix = '') => {
    if (p.ControlaStock !== undefined && parseInt(p.ControlaStock) === 0) return 'Sin límite';
    return `${prefix}${(parseFloat(p.Stock) || 0).toLocaleString('es-CL', { maximumFractionDigits: 3 })}${suffix}`;
  };

  if (disenoGridActual === 'compacto') {
    grid.innerHTML = productosCache.map(p => `
      <div class="product-card" onclick="agregarAlCarritoId(${p.ProductoID})" title="Clic para agregar a la venta">
        <div class="product-name" title="${escapeHtml(p.Nombre)}">${escapeHtml(p.Nombre)}</div>
        <div class="product-sku">${p.CodigoBarras ? '#' + p.CodigoBarras : (p.CodigoPLU ? 'PLU #' + p.CodigoPLU : 'Sin código')}</div>
        <div class="product-meta">
          <div class="product-price">$${formatNumber(p.PrecioVenta)}</div>
          <div class="product-stock" title="Stock en tienda">${formatStockLabel(p, '', ' disp.')}</div>
        </div>
      </div>
    `).join('');
  } else {
    grid.innerHTML = productosCache.map(p => `
      <div class="product-card product-card--foto" onclick="agregarAlCarritoId(${p.ProductoID})">
        ${fotoProducto(p, 'foto-prod--tarjeta')}
        <div class="product-name" title="${escapeHtml(p.Nombre)}">${escapeHtml(p.Nombre)}</div>
        <div class="product-sku">${p.CodigoBarras ? '#' + p.CodigoBarras : (p.CodigoPLU ? 'PLU #' + p.CodigoPLU : 'Sin código')}</div>
        <div class="product-meta">
          <div class="product-price">$${formatNumber(p.PrecioVenta)}</div>
          <div class="product-stock">${formatStockLabel(p, 'Stock: ', '')}</div>
        </div>
      </div>
    `).join('');
  }
}

async function cargarProductos(query = '') {
  const grid = document.getElementById('productGrid');
  if (!grid) return;

  let url = 'api/buscar_producto.php';
  if (query) {
    url += `?q=${encodeURIComponent(query)}`;
  } else if (modoPosLayout === 'tactil') {
    if (categoriaTactilActual > 0) {
      url += `?filtro=categoria&cat=${categoriaTactilActual}`;
    } else {
      url += `?filtro=todos`;
    }
  } else {
    if (filtroCatalogoActual === 'categoria' && categoriaFiltroActual > 0) {
      url += `?filtro=categoria&cat=${categoriaFiltroActual}`;
    } else {
      url += `?filtro=${encodeURIComponent(filtroCatalogoActual || 'mas_vendidos')}`;
    }
  }

  try {
    const res = await fetch(url);
    const data = await res.json();

    if (!data.success) throw new Error(data.error);

    productosCache = data.productos;
    renderProductosGrid();
  } catch (err) {
    grid.innerHTML = `<div style="grid-column: 1/-1; color: var(--danger); text-align: center; padding: 2rem;">Error al cargar productos: ${err.message}</div>`;
  }
}

function agregarAlCarritoId(id) {
  const p = productosCache.find(prod => prod.ProductoID == id);
  if (p) agregarAlCarrito(p);
}

function agregarAlCarrito(producto, cantidad = 1, factor = 1, precioPack = null, descPack = '', esPromoPack = false) {
  factor = parseFloat(factor) || 1;
  const precioBaseUnitario = parseInt(producto.PrecioVenta) || 0;

  // Si no vino precioPack explícito pero factor > 1 y tiene promo activa (ej. llamadas programáticas)
  if ((precioPack === null || precioPack === undefined) && factor > 1) {
    if (producto.PromoTipo === 'MULTIBUY' && parseFloat(producto.PromoCantMin) > 0) {
      const cantMin = parseFloat(producto.PromoCantMin);
      const precioOf = parseInt(producto.PromoPrecioOf);
      if (factor >= cantMin && factor % cantMin === 0) {
        precioPack = Math.round((factor / cantMin) * precioOf);
        esPromoPack = true;
      }
    } else if (producto.PromoTipo === 'DESCUENTO_UNIT' && parseFloat(producto.PromoDescPorc) > 0) {
      const descUnit = Math.round(precioBaseUnitario * (parseFloat(producto.PromoDescPorc) / 100));
      precioPack = Math.round((precioBaseUnitario - descUnit) * factor);
      esPromoPack = true;
    }
  }

  const precioUnitario = (precioPack !== null && precioPack !== undefined && parseInt(precioPack) > 0)
    ? parseInt(precioPack)
    : Math.round(precioBaseUnitario * (factor > 1 && factor === Math.floor(factor) ? factor : 1));

  const nombreFinal = descPack ? `${producto.Nombre} (${descPack})` : producto.Nombre;
  const codigoUsado = producto.CodigoAltMatch || producto.CodigoBarras || '';

  // Buscar si ya existe exactamente esta misma presentación (mismo producto y mismo factor/precio)
  const existIndex = cart.findIndex(item => item.ProductoID == producto.ProductoID && (item.factor || 1) == factor && item.PrecioVenta == precioUnitario);
  
  // Unidades físicas totales que este producto ya ocupa en el carrito
  const totalFisicoActual = cart
    .filter(item => item.ProductoID == producto.ProductoID)
    .reduce((sum, item) => sum + (item.cantidad * (item.factor || 1)), 0);

  const unidadesNuevas = cantidad * factor;

  const controlaStock = (producto.ControlaStock !== undefined && producto.ControlaStock !== null)
    ? (parseInt(producto.ControlaStock) === 1)
    : true;

  if (controlaStock && !window.PERMITIR_STOCK_NEGATIVO && (totalFisicoActual + unidadesNuevas > parseFloat(producto.Stock))) {
    toast(`No hay suficiente stock para "${producto.Nombre}". Disponible: ${producto.Stock} unidades (en carrito: ${totalFisicoActual}).`, 'warn');
    return;
  }

  if (existIndex > -1) {
    cart[existIndex].cantidad += cantidad;
  } else {
    cart.push({
      ProductoID: producto.ProductoID,
      CodigoBarras: codigoUsado,
      CodigoPLU: producto.CodigoPLU || '',
      Nombre: nombreFinal,
      NombreBase: producto.Nombre,
      PrecioBaseUnitario: precioBaseUnitario,
      PrecioVenta: precioUnitario,
      Stock: parseFloat(producto.Stock),
      ControlaStock: controlaStock,
      cantidad: cantidad,
      factor: factor,
      descPack: descPack,
      esPromoPack: esPromoPack,
      EsPesable: producto.EsPesable,
      Imagen: producto.Imagen || null,
      CategoriaID: producto.CategoriaID,
      PromocionID: factor <= 1 ? (producto.PromocionID || null) : null,
      PromoTipo: factor <= 1 ? (producto.PromoTipo || null) : null,
      PromoCantMin: factor <= 1 ? (parseFloat(producto.PromoCantMin) || 0) : 0,
      PromoDescPorc: factor <= 1 ? (parseFloat(producto.PromoDescPorc) || 0) : 0,
      PromoPrecioOf: factor <= 1 ? (parseInt(producto.PromoPrecioOf) || 0) : 0
    });
  }

  playBeep();
  renderCart();
}

async function eliminarItemCarrito(index) {
  const item = cart[index];
  if (!item) return;

  const reqSup = (window.CONFIG_SUPERVISION?.POS_REQ_SUPERVISOR_ELIMINAR_ITEM ?? 'SI') === 'SI';
  if (window.CURRENT_USER_ROL === 'Cajero' && reqSup) {
    const auth = await pedirAutorizacionSupervisor('eliminar_item_carrito', item.Nombre);
    if (!auth.autorizado) return;
  } else {
    const ok = await confirmDialog({
      title: 'Quitar producto',
      message: `¿Seguro que deseas quitar "${item.Nombre}" del carrito?`,
      confirmText: 'Quitar',
      danger: true
    });
    if (!ok) return;
  }

  cart.splice(index, 1);
  if (cart.length === 0) {
    resetDescuento();
  } else {
    onDescuentoInputChange();
  }
  renderCart();
  toast(`"${item.Nombre}" retirado del carrito.`, 'info');
}

function cambiarCantidad(index, delta) {
  const item = cart[index];
  if (!item) return;

  const step = (parseInt(item.EsPesable) === 1) ? 0.1 : 1;
  const nuevaCant = Math.round((item.cantidad + (delta * step)) * 1000) / 1000;

  if (nuevaCant <= 0) {
    eliminarItemCarrito(index);
    return;
  }

  const factor = item.factor || 1;
  const totalFisicoOtros = cart
    .filter((it, idx) => idx !== index && it.ProductoID === item.ProductoID)
    .reduce((sum, it) => sum + (it.cantidad * (it.factor || 1)), 0);

  const controlaStock = item.ControlaStock !== undefined ? item.ControlaStock : true;
  if (controlaStock && !window.PERMITIR_STOCK_NEGATIVO && ((totalFisicoOtros + (nuevaCant * factor)) > item.Stock)) {
    toast(`Stock máximo disponible: ${item.Stock} unidades (${Math.floor(item.Stock / factor)} packs)`, 'warn');
    return;
  }
  item.cantidad = nuevaCant;
  onDescuentoInputChange();
  renderCart();
}

function calcularDescuentoItem(item) {
  if (!item.PromocionID || !item.PromoTipo) return 0;
  
  if (item.PromoTipo === 'DESCUENTO_UNIT') {
    const descUnit = Math.round(item.PrecioVenta * (item.PromoDescPorc / 100));
    return Math.round(item.cantidad * descUnit);
  } else if (item.PromoTipo === 'MULTIBUY') {
    const cantMin = item.PromoCantMin;
    const precioOf = item.PromoPrecioOf;
    
    if (item.cantidad >= cantMin) {
      const packs = Math.floor(item.cantidad / cantMin);
      const resto = item.cantidad % cantMin;
      const subtotalConPromo = (packs * precioOf) + (resto * item.PrecioVenta);
      const subtotalNormal = item.cantidad * item.PrecioVenta;
      return Math.max(0, subtotalNormal - subtotalConPromo);
    }
  }
  return 0;
}

function renderCart() {
  const container = document.getElementById('cartItems');
  const totalEl = document.getElementById('cartTotal');
  const superTable = document.getElementById('cartTable');
  const superTableBody = document.getElementById('cartTableBody');
  const superTableEmpty = document.getElementById('cartTableEmpty');
  const superTotalEl = document.getElementById('superCartTotal');
  const superItemCountEl = document.getElementById('superItemCount');

  let totalFinal = getCartTotal();

  // 1. RENDER VISTA ESTÁNDAR (Clásico y Táctil)
  if (container) {
    if (cart.length === 0) {
      container.innerHTML = `
        <div class="cart-empty">
          <i class="fa-solid fa-basket-shopping"></i>
          <p>El carrito está vacío</p>
          <span>Escanea o haz clic en un producto</span>
        </div>
      `;
    } else {
      container.innerHTML = cart.map((item, idx) => {
        const subtotalNormal = item.cantidad * item.PrecioVenta;
        const desc = calcularDescuentoItem(item);
        const subtotalFinal = subtotalNormal - desc;

        let promoBadgeHtml = '';
        let oldPriceHtml = '';

        if (desc > 0) {
          if (item.PromoTipo === 'DESCUENTO_UNIT') {
            promoBadgeHtml = `<span class="promo-badge">-${item.PromoDescPorc}% Dcto</span>`;
          } else if (item.PromoTipo === 'MULTIBUY') {
            promoBadgeHtml = `<span class="promo-badge promo-badge--pack">Promo Pack</span>`;
          }
          oldPriceHtml = `<span class="cart-item__old">$${formatNumber(subtotalNormal)}</span>`;
        } else if (item.esPromoPack) {
          promoBadgeHtml = `<span class="promo-badge promo-badge--pack">Promo Pack</span>`;
          const subtotalBase = item.cantidad * Math.round((item.PrecioBaseUnitario || item.PrecioVenta) * (item.factor || 1));
          if (subtotalBase > subtotalNormal) {
            oldPriceHtml = `<span class="cart-item__old">$${formatNumber(subtotalBase)}</span>`;
          }
        }

        return `
          <div class="cart-item">
            <div class="cart-item__main">
              ${fotoProducto(item, 'foto-prod--mini')}
              <div>
                <div class="cart-item__name">${escapeHtml(item.Nombre)}</div>
                <div class="cart-item__unit">$${formatNumber(item.PrecioVenta)} c/u ${promoBadgeHtml}</div>
              </div>
            </div>

            <div class="cart-item__actions">
              <div class="qty-controls">
                <button class="btn-qty" onclick="cambiarCantidad(${idx}, -1)">&minus;</button>
                <span class="qty-value">${item.cantidad}</span>
                <button class="btn-qty" onclick="cambiarCantidad(${idx}, 1)">+</button>
              </div>
              <div class="cart-item__subtotal">
                ${oldPriceHtml}<span>$${formatNumber(subtotalFinal)}</span>
                <button type="button" class="btn-delete-item" onclick="eliminarItemCarrito(${idx})" title="Eliminar producto del carrito">
                  <i class="fa-solid fa-trash-can"></i>
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // 2. RENDER VISTA SUPERMERCADO (Tabla central amplia)
  if (superTableBody) {
    if (cart.length === 0) {
      if (superTableEmpty) superTableEmpty.style.display = 'block';
      if (superTable) superTable.style.display = 'none';
      superTableBody.innerHTML = '';
    } else {
      if (superTableEmpty) superTableEmpty.style.display = 'none';
      if (superTable) superTable.style.display = 'table';
      
      superTableBody.innerHTML = cart.map((item, idx) => {
        const subtotalNormal = item.cantidad * item.PrecioVenta;
        const desc = calcularDescuentoItem(item);
        const subtotalFinal = subtotalNormal - desc;

        let promoCellHtml = '<span style="color: var(--text-muted);">&minus;</span>';
        if (desc > 0) {
          if (item.PromoTipo === 'DESCUENTO_UNIT') {
            promoCellHtml = `<span class="promo-badge">-${item.PromoDescPorc}% ($${formatNumber(desc)})</span>`;
          } else if (item.PromoTipo === 'MULTIBUY') {
            promoCellHtml = `<span class="promo-badge promo-badge--pack">Pack (-$${formatNumber(desc)})</span>`;
          }
        } else if (item.esPromoPack) {
          const ahorro = Math.max(0, (((item.PrecioBaseUnitario || item.PrecioVenta) * (item.factor || 1)) - item.PrecioVenta) * item.cantidad);
          promoCellHtml = `<span class="promo-badge promo-badge--pack">Pack (-$${formatNumber(ahorro)})</span>`;
        }

        const sku = item.CodigoBarras ? item.CodigoBarras : (item.CodigoPLU ? `PLU #${item.CodigoPLU}` : '&minus;');
        const esPesableBadge = parseInt(item.EsPesable) === 1 ? '<span style="font-size: 0.72rem; color: #818cf8; margin-left: 0.4rem;"><i class="fa-solid fa-weight-scale"></i> Kg</span>' : '';

        return `
          <tr>
            <td class="item-num" style="text-align: center;">${idx + 1}</td>
            <td class="item-sku">${sku}</td>
            <td>
              <div class="item-desc item-desc--foto">${fotoProducto(item, 'foto-prod--mini')}<span>${escapeHtml(item.Nombre)} ${esPesableBadge}</span></div>
            </td>
            <td class="item-price">$${formatNumber(item.PrecioVenta)}</td>
            <td style="text-align: center;">
              <div class="qty-controls" style="display: inline-flex;">
                <button type="button" class="btn-qty" onclick="cambiarCantidad(${idx}, -1)">&minus;</button>
                <span class="qty-value">${item.cantidad}</span>
                <button type="button" class="btn-qty" onclick="cambiarCantidad(${idx}, 1)">+</button>
              </div>
            </td>
            <td>${promoCellHtml}</td>
            <td class="item-subtotal">$${formatNumber(subtotalFinal)}</td>
            <td style="text-align: center;">
              <button type="button" class="btn-delete-item" onclick="eliminarItemCarrito(${idx})" title="Quitar producto de la venta">
                <i class="fa-solid fa-trash-can" style="font-size: 1.05rem;"></i>
              </button>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // Totales en ambos formatos
  if (totalEl) totalEl.textContent = `$${formatNumber(totalFinal)}`;
  if (superTotalEl) superTotalEl.textContent = `$${formatNumber(totalFinal)}`;
  if (superItemCountEl) {
    const totalCant = cart.reduce((s, i) => s + i.cantidad, 0);
    const itemS = cart.length === 1 ? 'ítem' : 'ítems';
    superItemCountEl.textContent = `${cart.length} ${itemS} (${totalCant} un.)`;
  }

  // Cliente, Documento, Descuento y Vale ahora viven dentro del modal de pago,
  // así que si se editan con el modal abierto hay que refrescar el total y el vuelto ahí también.
  const pagoModalEl = document.getElementById('pagoModal');
  if (pagoModalEl && pagoModalEl.style.display === 'flex') {
    actualizarTotalesPago();
    calcularVueltoModal();
  }

  // Actualizar el infoEl dinámicamente según el estado del carrito
  const infoEl = document.getElementById('valeAplicadoInfo');
  if (valeAplicado && infoEl) {
    const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
    const subtotalTrasDescuento = Math.max(0, getCartSubtotal() - descGlobal);
    if (valeAplicado.codigo.startsWith('TC-') && subtotalTrasDescuento < valeAplicado.disponible) {
      infoEl.style.display = 'block';
      infoEl.style.color = 'var(--danger)';
      infoEl.textContent = `Cambio inválido: el total de la compra ($${formatNumber(subtotalTrasDescuento)}) debe ser igual o mayor al Ticket de Cambio ($${formatNumber(valeAplicado.disponible)}).`;
    } else {
      infoEl.style.display = 'block';
      infoEl.style.color = 'var(--success)';
      infoEl.textContent = `Vale válido: se aplican $${formatNumber(getValeMontoAplicado())} de $${formatNumber(valeAplicado.disponible)} disponibles.`;
    }
  }
}

function getCartSubtotal() {
  return cart.reduce((sum, item) => sum + (item.cantidad * item.PrecioVenta) - calcularDescuentoItem(item), 0);
}

function getValeMontoAplicado() {
  if (!valeAplicado) return 0;
  const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
  const subtotalTrasDescuento = Math.max(0, getCartSubtotal() - descGlobal);
  
  // Si es un Ticket de Cambio (TC-), el subtotal debe ser igual o mayor al saldo del vale
  if (valeAplicado.codigo.startsWith('TC-') && subtotalTrasDescuento < valeAplicado.disponible) {
    return 0;
  }
  
  return Math.min(valeAplicado.disponible, subtotalTrasDescuento);
}

function getCartTotal() {
  const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
  const subtotal = Math.max(0, getCartSubtotal() - descGlobal);
  return Math.max(0, subtotal - getValeMontoAplicado());
}

async function aplicarValeCarrito() {
  const codigo = document.getElementById('valeCodigoInput').value.trim().toUpperCase();
  const infoEl = document.getElementById('valeAplicadoInfo');

  if (!codigo) {
    valeAplicado = null;
    infoEl.style.display = 'none';
    renderCart();
    return;
  }

  try {
    const res = await fetch(`api/verificar_vale.php?codigo=${encodeURIComponent(codigo)}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    // Auto-llenar el código del vale real por si se buscó por número de boleta
    valeAplicado = { codigo: data.codigo, disponible: data.disponible };
    document.getElementById('valeCodigoInput').value = data.codigo;
    
    // Validar restricción inmediata de Ticket de Cambio
    const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
    const subtotalTrasDescuento = Math.max(0, getCartSubtotal() - descGlobal);
    if (data.codigo.startsWith('TC-') && subtotalTrasDescuento < data.disponible) {
      valeAplicado = null;
      document.getElementById('valeCodigoInput').value = '';
      throw new Error(`Para cambios de mercadería, el total de la compra ($${formatNumber(subtotalTrasDescuento)}) debe ser igual o mayor al valor del Ticket de Cambio ($${formatNumber(data.disponible)}).`);
    }

    renderCart();
    infoEl.style.display = 'block';
    infoEl.style.color = 'var(--success)';
    infoEl.textContent = `Vale válido: se aplican $${formatNumber(getValeMontoAplicado())} de $${formatNumber(data.disponible)} disponibles.`;
  } catch (err) {
    valeAplicado = null;
    renderCart();
    infoEl.style.display = 'block';
    infoEl.style.color = 'var(--danger)';
    infoEl.textContent = err.message;
  }
}

/* Modal FormPagoPOS */
function abrirModalPago() {
  if (cart.length === 0) {
    toast('Agrega productos al carrito antes de cobrar.', 'warn');
    return;
  }

  // Al cobrar una mesa se propone la propina sugerida; en venta directa, sin propina.
  // En ambos casos el cajero la cambia si el cliente quiere dar menos o nada.
  propinaModo = (window.PROPINA_ACTIVA && mesaPedidoActivo) ? 'sugerida' : '0';
  const otroPropina = document.getElementById('propinaOtroInput');
  if (otroPropina) otroPropina.value = '';
  actualizarTotalesPago();
  const baseCobro = getCartTotal() + getPropina();
  document.getElementById('montoRecibidoModal').value = baseCobro + getRedondeoEfectivo(baseCobro);
  calcularVueltoModal();

  const modal = document.getElementById('pagoModal');
  modal.style.display = 'flex';
}

function cerrarModalPago() {
  document.getElementById('pagoModal').style.display = 'none';
}

function setFormaPago(metodo, btn) {
  metodoSeleccionadoModal = metodo;

  document.querySelectorAll('.btn-metodo').forEach(b => b.classList.remove('active', 'btn-primary'));
  if (btn) btn.classList.add('active', 'btn-primary');

  const pnlEfec = document.getElementById('panelEfectivoModal');
  const pnlMix = document.getElementById('panelMixtoModal');
  const pnlVale = document.getElementById('panelValeModal');

  if (pnlEfec) pnlEfec.style.display = metodo === 'Efectivo' ? 'block' : 'none';
  if (pnlMix) pnlMix.style.display = metodo === 'Mixto' ? 'block' : 'none';
  if (pnlVale) pnlVale.style.display = metodo === 'Vale' ? 'block' : 'none';

  // La propina no aplica a crédito/puntos: se oculta y se recalcula el total.
  const bloqueProp = document.getElementById('bloquePropina');
  if (bloqueProp) bloqueProp.style.opacity = ['Credito', 'Puntos'].includes(metodo) ? '0.4' : '';
  actualizarTotalesPago();
  calcularVueltoModal();
}

function setMontoQuick(val) {
  const baseCobro = getCartTotal() + getPropina();
  const total = baseCobro + getRedondeoEfectivo(baseCobro);
  const input = document.getElementById('montoRecibidoModal');
  if (val === 'exacto') {
    input.value = total;
  } else {
    input.value = val;
  }
  calcularVueltoModal();
}

function calcularVueltoModal() {
  const baseCobro = getCartTotal() + getPropina();
  const total = baseCobro + getRedondeoEfectivo(baseCobro);
  const recibido = parseInt(document.getElementById('montoRecibidoModal').value) || 0;
  const vueltoEl = document.getElementById('vueltoModal');

  if (recibido >= total) {
    vueltoEl.value = `$${formatNumber(recibido - total)}`;
  } else {
    vueltoEl.value = '$0';
  }
}

async function confirmarPagoModal() {
  // Validar restricciones de Ticket de Cambio antes de proceder
  if (valeAplicado && valeAplicado.codigo.startsWith('TC-')) {
    const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;
    const subtotalTrasDescuento = Math.max(0, getCartSubtotal() - descGlobal);
    if (subtotalTrasDescuento < valeAplicado.disponible) {
      toast(`Para cambios de mercadería, el total de la compra ($${formatNumber(subtotalTrasDescuento)}) debe ser igual o mayor al valor del Ticket de Cambio ($${formatNumber(valeAplicado.disponible)}).`, 'error');
      return;
    }
  }

  const total = getCartTotal();
  const tipoDoc = document.getElementById('tipoDocumento').value;
  const clienteID = document.getElementById('clienteSelect').value;
  const descGlobal = parseInt(document.getElementById('descuentoGlobal').value) || 0;

  // Validación de descuento que requiera supervisor
  const subtotalBruto = cart.reduce((s, i) => s + (i.cantidad * i.PrecioVenta), 0);
  const maxPorc = parseFloat(window.CONFIG_SUPERVISION?.POS_DESCUENTO_MAX_PORC ?? 5);
  const pctEfectivo = subtotalBruto > 0 ? (descGlobal / subtotalBruto) * 100 : 0;

  let supervisorPass = null;
  if (window.CURRENT_USER_ROL === 'Cajero' && descGlobal > 0 && (pctEfectivo > maxPorc || maxPorc === 0)) {
    if (supervisorPassAutorizadoDescuento) {
      supervisorPass = supervisorPassAutorizadoDescuento;
    } else {
      const inputInline = document.getElementById('inputPassSupervisorInline');
      if (inputInline && inputInline.value.trim() !== '') {
        const okInline = await validarSupervisorDescuentoInline();
        if (!okInline) return;
        supervisorPass = supervisorPassAutorizadoDescuento;
      } else {
        const auth = await pedirAutorizacionSupervisor('descuento_excedido', `Descuento de $${formatNumber(descGlobal)} (${pctEfectivo.toFixed(1)}%)`);
        if (!auth.autorizado) {
          return;
        }
        supervisorPass = auth.supervisor_pass;
        supervisorPassAutorizadoDescuento = auth.supervisor_pass;
        const boxInline = document.getElementById('boxSupervisorAuthInline');
        const boxOk = document.getElementById('boxSupervisorAuthOk');
        const txtOk = document.getElementById('txtSupervisorAuthOk');
        if (boxInline) boxInline.style.display = 'none';
        if (boxOk) {
          boxOk.style.display = 'flex';
          if (txtOk) txtOk.textContent = `Autorizado por ${auth.supervisor_nombre}`;
        }
      }
    }
  }

  let pagos = [];
  // Propina voluntaria y regla de redondeo en efectivo (Ley 20.956)
  const propina = getPropina();
  const baseCobro = total + propina;
  const redondeo = getRedondeoEfectivo(baseCobro);
  const totalCobrar = baseCobro + redondeo;
  let recibido = totalCobrar;
  let vuelto = 0;

  if (metodoSeleccionadoModal === 'Efectivo') {
    recibido = parseInt(document.getElementById('montoRecibidoModal').value) || totalCobrar;
    if (recibido < totalCobrar) {
      toast(`El monto recibido ($${formatNumber(recibido)}) es menor al total a cobrar ($${formatNumber(totalCobrar)}).`, 'warn');
      return;
    }
    vuelto = Math.max(0, recibido - totalCobrar);
    pagos.push({ metodo: 'Efectivo', monto: totalCobrar });
  } else if (metodoSeleccionadoModal === 'Mixto') {
    const efec = parseInt(document.getElementById('mixtoEfectivo').value) || 0;
    const tarj = parseInt(document.getElementById('mixtoTarjeta').value) || 0;
    const transf = parseInt(document.getElementById('mixtoTransf').value) || 0;
    const sumaMixto = efec + tarj + transf;

    if (sumaMixto < totalCobrar) {
      toast(`La suma del pago mixto ($${formatNumber(sumaMixto)}) no cubre el total a cobrar ($${formatNumber(totalCobrar)}${propina ? ', con propina' : ''}).`, 'warn');
      return;
    }

    if (efec > 0) pagos.push({ metodo: 'Efectivo', monto: efec });
    if (tarj > 0) pagos.push({ metodo: 'Tarjeta Debito', monto: tarj });
    if (transf > 0) pagos.push({ metodo: 'Transferencia', monto: transf });
  } else if (metodoSeleccionadoModal === 'Credito' || metodoSeleccionadoModal === 'Puntos') {
    if (!clienteID) {
      toast('Debes seleccionar un Cliente para pagos a Crédito / Fiado o Puntos.', 'warn');
      return;
    }
    const metodoDb = metodoSeleccionadoModal === 'Credito' ? 'Credito Interno' : 'Puntos';
    pagos.push({ metodo: metodoDb, monto: total }); // sin propina: getPropina() ya es 0 aquí
  } else {
    pagos.push({ metodo: metodoSeleccionadoModal, monto: totalCobrar });
  }

  const btn = document.getElementById('btnConfirmarPagoModal');
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Registrando Venta...`;

  try {
    const res = await fetch('api/registrar_venta.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.CSRF_TOKEN },
      body: JSON.stringify({
        items: cart.map(i => ({
          producto_id: i.ProductoID,
          cantidad: i.cantidad,
          factor: i.factor || 1,
          precio_unitario: i.PrecioVenta,
          nombre_item: i.Nombre,
          descripcion_pack: i.descPack || ''
        })),
        tipo_documento: tipoDoc,
        cliente_id: clienteID,
        descuento_global: descGlobal,
        supervisor_pass: supervisorPass,
        vale_codigo: valeAplicado ? valeAplicado.codigo : null,
        cotizacion_id: cotizacionActiva,
        mesa_pedido_id: mesaPedidoActivo ? mesaPedidoActivo.id : null,
        propina: propina,
        pagos: pagos,
        monto_pagado: recibido,
        vuelto: vuelto
      })
    });

    const data = await res.json();

    if (!data.success) throw new Error(data.error);

    cerrarModalPago();

    // El vale aplicado también es un "medio de pago" en el comprobante
    const pagosTicket = [];
    if (valeAplicado) {
      pagosTicket.push({ metodo: 'Vale Devolucion', monto: getValeMontoAplicado() });
    }
    pagos.forEach(p => pagosTicket.push(p));

    const descPromos = cart.reduce((s, i) => s + calcularDescuentoItem(i), 0);
    mostrarTicket(data, cart, total, recibido, vuelto, pagosTicket, {
      subtotal: Math.round(subtotalBruto),
      descuento: Math.round(descPromos) + descGlobal,
      redondeo: data.redondeo !== undefined ? data.redondeo : redondeo
    });

    cart = [];
    cotizacionActiva = null;
    mesaPedidoActivo = null;
    window.actualizarBannerMesa?.();
    resetDescuento();
    valeAplicado = null;
    document.getElementById('valeCodigoInput').value = '';
    document.getElementById('valeAplicadoInfo').style.display = 'none';
    renderCart();
    cargarProductos('');

  } catch (err) {
    toast('Error al registrar venta: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="fa-solid fa-check-double"></i> CONFIRMAR E IMPRIMIR VENTA`;
  }
}

async function guardarCotizacion() {
  if (cart.length === 0) {
    toast('El carrito está vacío.', 'warn');
    return;
  }

  const ok = await confirmDialog({
    title: 'Pausar venta',
    message: 'Se guarda como cotización pendiente con el cliente asignado. La puedes retomar desde "Pendientes" o desde Cotizaciones.',
    confirmText: 'Pausar',
  });
  if (!ok) return;

  const clienteID = document.getElementById('clienteSelect').value || null;

  try {
    const res = await fetch('api/cotizaciones.php?action=save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.CSRF_TOKEN },
      body: JSON.stringify({
        cliente_id: clienteID,
        items: cart.map(i => ({
          producto_id: i.ProductoID,
          cantidad: i.cantidad,
          precio: i.PrecioVenta,
          descuento: calcularDescuentoItem(i),
        })),
      })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    toast(`Venta pausada como cotización #${data.cotizacion_id}.`, 'success');
    cart = [];
    cotizacionActiva = null;
    resetDescuento();
    renderCart();
  } catch (err) {
    toast('Error al guardar cotización: ' + err.message, 'error');
  }
}

async function abrirModalCotizaciones() {
  const modal = document.getElementById('cotizacionesModal');
  const lista = document.getElementById('cotizacionesLista');
  modal.style.display = 'flex';
  lista.innerHTML = '<p style="text-align: center; color: var(--text-muted);">Cargando pendientes...</p>';

  try {
    const res = await fetch('api/cotizaciones.php?action=list&estado=Pendiente');
    const data = await res.json();

    if (!data.success || data.cotizaciones.length === 0) {
      lista.innerHTML = '<p style="text-align: center; color: var(--text-muted); padding: 1rem;">No hay ventas pausadas pendientes.</p>';
      return;
    }

    lista.innerHTML = data.cotizaciones.map(c => `
      <div style="background: rgba(15,23,42,0.6); border: 1px solid var(--border-dark); padding: 0.75rem 1rem; border-radius: 8px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <strong style="color: #fff;">#${c.CotizacionID} · ${escapeHtml(c.Cliente)}</strong>
          <div style="font-size: 0.8rem; color: var(--text-muted);">$${formatNumber(c.Total)} • ${c.Items} ítem(s) • ${c.FechaCotizacion}</div>
        </div>
        <button onclick="cargarCotizacion(${c.CotizacionID})" class="btn btn-primary" style="padding: 0.4rem 0.75rem; font-size: 0.8rem;">
          <i class="fa-solid fa-arrow-rotate-left"></i> Restaurar
        </button>
      </div>
    `).join('');
  } catch (err) {
    lista.innerHTML = `<p style="color: var(--danger);">Error: ${err.message}</p>`;
  }
}

async function cargarCotizacion(id) {
  try {
    const res = await fetch(`api/cotizaciones.php?action=get&id=${id}&restore=1`);
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    cart = data.detalles.map(d => ({
      ProductoID: d.ProductoID,
      Nombre: d.Nombre,
      Imagen: d.Imagen || null,
      CategoriaID: d.CategoriaID,
      PrecioVenta: parseInt(d.PrecioUnitario),
      Stock: parseFloat(d.Stock),
      ControlaStock: (d.ControlaStock !== undefined && d.ControlaStock !== null) ? (parseInt(d.ControlaStock) === 1) : true,
      cantidad: parseFloat(d.Cantidad),
      PromocionID: d.PromocionID || null,
      PromoTipo: d.PromoTipo || null,
      PromoCantMin: parseFloat(d.PromoCantMin) || 0,
      PromoDescPorc: parseFloat(d.PromoDescPorc) || 0,
      PromoPrecioOf: parseInt(d.PromoPrecioOf) || 0
    }));

    cotizacionActiva = parseInt(id) || null;
    if (data.cotizacion && data.cotizacion.ClienteID) {
      const sel = document.getElementById('clienteSelect');
      if (sel) sel.value = String(data.cotizacion.ClienteID);
    }

    renderCart();
    cerrarModalCotizaciones();
    toast(`Cotización #${id} cargada al carrito.`, 'success');
  } catch (err) {
    toast('Error al restaurar cotización: ' + err.message, 'error');
  }
}

function cerrarModalCotizaciones() {
  document.getElementById('cotizacionesModal').style.display = 'none';
}

function abrirModalMovimiento() {
  document.getElementById('posMovMonto').value = '';
  document.getElementById('posMovConcepto').value = '';
  document.getElementById('movimientoModal').style.display = 'flex';
}

function cerrarModalMovimiento() {
  document.getElementById('movimientoModal').style.display = 'none';
}

async function registrarMovimientoPos() {
  const tipo = document.getElementById('posMovTipo').value;
  const monto = parseInt(document.getElementById('posMovMonto').value) || 0;
  const concepto = document.getElementById('posMovConcepto').value.trim();

  if (monto <= 0) {
    toast('Ingresa un monto válido mayor a 0.', 'warn');
    return;
  }

  const btn = document.getElementById('btnRegistrarMovimientoPos');
  btn.disabled = true;

  try {
    const res = await fetch('api/movimiento_caja.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': window.CSRF_TOKEN },
      body: JSON.stringify({ tipo, monto, concepto })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);

    toast(data.mensaje, 'success');
    cerrarModalMovimiento();
  } catch (err) {
    toast('Error al registrar movimiento: ' + err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

const NOMBRE_PAGO = {
  'Efectivo': 'Efectivo',
  'Tarjeta Debito': 'Tarjeta débito',
  'Tarjeta Credito': 'Tarjeta crédito',
  'Tarjeta': 'Tarjeta',
  'Transferencia': 'Transferencia',
  'Credito Interno': 'Crédito interno (fiado)',
  'Credito': 'Crédito interno (fiado)',
  'Fiado': 'Crédito interno (fiado)',
  'Puntos': 'Puntos',
  'Vale Devolucion': 'Vale / Nota de crédito',
};

function mostrarTicket(data, items, total, pagado, vuelto, pagos, meta) {
  meta = meta || {};
  document.getElementById('ticketFecha').textContent = data.fecha || '';
  document.getElementById('ticketVentaNum').textContent = 'N° ' + (data.venta_id || '-');

  const detalleEl = document.getElementById('ticketDetalle');
  detalleEl.innerHTML = items.map(i => {
    const lineTotal = Math.round(i.cantidad * i.PrecioVenta);
    return `<div class="tk-item-line"><span>${escapeHtml(i.Nombre).substring(0, 24)}</span><span>$${formatNumber(lineTotal)}</span></div>` +
           `<div class="tk-item-sub">${i.cantidad} x $${formatNumber(i.PrecioVenta)}</div>`;
  }).join('');

  const descuento = meta.descuento || 0;
  const subtotal = meta.subtotal != null ? meta.subtotal : total;
  const subRow = document.getElementById('ticketSubtotalRow');
  const descRow = document.getElementById('ticketDescuentoRow');
  if (descuento > 0) {
    subRow.style.display = 'flex';
    document.getElementById('ticketSubtotal').textContent = `$${formatNumber(subtotal)}`;
    descRow.style.display = 'flex';
    document.getElementById('ticketDescuento').textContent = `-$${formatNumber(descuento)}`;
  } else {
    subRow.style.display = 'none';
    descRow.style.display = 'none';
  }
  document.getElementById('ticketTotal').textContent = `$${formatNumber(total)}`;

  // Propina: fuera del total de la venta (no va en la boleta), pero sí en lo pagado.
  const propinaTk = parseInt(data.propina) || 0;
  const boxPropina = document.getElementById('ticketPropinaBox');
  if (boxPropina) {
    boxPropina.style.display = propinaTk > 0 ? 'block' : 'none';
    document.getElementById('ticketPropina').textContent = `$${formatNumber(propinaTk)}`;
    document.getElementById('ticketTotalPagado').textContent = `$${formatNumber(total + propinaTk)}`;
  }

  // Redondeo Ley 20.956 (pago en efectivo)
  const redTk = parseInt(data.redondeo) || (meta && parseInt(meta.redondeo)) || 0;
  const boxRedondeo = document.getElementById('ticketRedondeoBox');
  if (boxRedondeo) {
    if (redTk !== 0) {
      boxRedondeo.style.display = 'block';
      const difTxt = redTk > 0 ? `+$${formatNumber(redTk)}` : `-$${formatNumber(Math.abs(redTk))}`;
      document.getElementById('ticketRedondeo').textContent = difTxt;
      document.getElementById('ticketTotalEfectivo').textContent = `$${formatNumber(total + propinaTk + redTk)}`;
    } else {
      boxRedondeo.style.display = 'none';
    }
  }

  const pagosEl = document.getElementById('ticketPagos');
  const listaPagos = (pagos && pagos.length)
    ? pagos
    : [{ metodo: 'Efectivo', monto: pagado }];
  pagosEl.innerHTML = listaPagos
    .map(p => `<div><span>${NOMBRE_PAGO[p.metodo] || p.metodo}</span><span>$${formatNumber(p.monto)}</span></div>`)
    .join('');

  document.getElementById('ticketVuelto').textContent = `$${formatNumber(vuelto)}`;
  document.getElementById('ticketVueltoRow').style.display = vuelto > 0 ? 'flex' : 'none';

  // Comprobante de crédito interno / fiado
  const credBox = document.getElementById('ticketCreditoBox');
  if (data.credito) {
    const c = data.credito;
    document.getElementById('tkCredCliente').textContent = c.cliente || '';
    const rutRow = document.getElementById('tkCredRutRow');
    if (c.rut) {
      rutRow.style.display = 'flex';
      document.getElementById('tkCredRut').textContent = c.rut;
    } else {
      rutRow.style.display = 'none';
    }
    document.getElementById('tkCredMonto').textContent = `$${formatNumber(c.monto)}`;
    document.getElementById('tkCredSaldo').textContent = `$${formatNumber(c.saldo_deudor)}`;
    document.getElementById('tkCredCupo').textContent = `$${formatNumber(c.cupo_disponible)}`;
    credBox.style.display = 'block';
  } else {
    credBox.style.display = 'none';
  }

  // Mostrar u ocultar sección DTE según la respuesta
  const dteInfo = document.getElementById('ticketDteInfo');
  const dteFolio = document.getElementById('ticketDteFolio');
  const dtePdfBtn = document.getElementById('ticketDtePdfBtn');
  const localPrintBtn = document.getElementById('ticketLocalPrintBtn');
  const dtePrintBtn = document.getElementById('ticketDtePrintBtn');

  // El comprobante interno SIEMPRE se puede imprimir (es el respaldo del local y,
  // en ventas a crédito, lleva la firma del cliente).
  if (localPrintBtn) localPrintBtn.style.display = 'inline-flex';

  if (dteInfo && dteFolio && dtePdfBtn) {
    if (data.dte && data.dte.success) {
      dteFolio.textContent = `Folio: ${data.dte.folio}`;
      dtePdfBtn.href = data.dte.pdf_url;
      dtePdfBtn.style.display = 'inline-flex';
      dteInfo.style.display = 'block';

      if (dtePrintBtn) {
        dtePrintBtn.style.display = 'inline-flex';
        dtePrintBtn.dataset.url = data.dte.pdf_url;
      }

      // Impresión directa de la boleta electrónica (salvo venta a crédito:
      // ahí el cajero imprime primero el comprobante firmado).
      if (!data.credito) {
        setTimeout(() => imprimirPdfDirecto(data.dte.pdf_url), 300);
      }
    } else if (data.dte && data.dte.estado) {
      // e-Boleta no emitida en el momento: la venta es válida y la boleta queda en cola.
      const textos = {
        Pendiente: 'Boleta en proceso: se emitirá automáticamente al recuperar la conexión con el SII.',
        Revisar: 'Boleta enviada sin confirmación del SII: un administrador debe revisarla.',
        Error: 'El SII rechazó la boleta: un administrador debe revisarla.'
      };
      dteFolio.textContent = textos[data.dte.estado] || ('Boleta: ' + data.dte.estado);
      dteInfo.style.display = 'block';
      dtePdfBtn.style.display = 'none';
      if (dtePrintBtn) dtePrintBtn.style.display = 'none';
      const esConexion = !data.dte.error || /conexi[oó]n|internet/i.test(data.dte.error);
      if (data.dte.estado === 'Pendiente' && !esConexion) {
        dteFolio.textContent = 'Boleta pendiente: un administrador debe revisar la configuración del SII.';
      }
      toast((data.dte.estado === 'Pendiente' && esConexion ? textos.Pendiente : (data.dte.error || textos[data.dte.estado] || 'La boleta electrónica quedó pendiente.')),
            data.dte.estado === 'Pendiente' ? 'warn' : 'error', { duration: 9000 });
    } else {
      dteInfo.style.display = 'none';
      dtePdfBtn.style.display = 'none';
      if (dtePrintBtn) dtePrintBtn.style.display = 'none';
    }
  }

  const modal = document.getElementById('ticketModal');
  modal.style.display = 'flex';
}

function imprimirPdfDirecto(pdfUrl) {
  const oldIframe = document.getElementById('printIframe');
  if (oldIframe) {
    oldIframe.parentNode.removeChild(oldIframe);
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'printIframe';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.src = pdfUrl;

  iframe.onload = function() {
    try {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch (e) {
      console.error("Error al imprimir el PDF:", e);
      window.open(pdfUrl, '_blank');
    }
  };

  document.body.appendChild(iframe);
}

function cerrarTicket() {
  document.getElementById('ticketModal').style.display = 'none';
  document.getElementById('posSearch').focus();
}

// Esc o un clic fuera del comprobante lo cierra y deja la caja lista para la siguiente venta.
document.addEventListener('keydown', (e) => {
  const modal = document.getElementById('ticketModal');
  if (e.key === 'Escape' && modal && modal.style.display === 'flex') {
    e.preventDefault();
    cerrarTicket();
  }
});
document.addEventListener('click', (e) => {
  if (e.target && e.target.id === 'ticketModal') cerrarTicket();
});

function formatNumber(num) {
  return new Intl.NumberFormat('es-CL').format(num);
}

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, function(m) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m];
  });
}

// ----------------------------------------------------
// BLOQUEO RÁPIDO DE PANTALLA DE CAJA (LOCK SCREEN)
// ----------------------------------------------------
let posLockClockInterval = null;

function actualizarRelojBloqueo() {
  const now = new Date();
  const timeEl = document.getElementById('posLockClockTime');
  const dateEl = document.getElementById('posLockClockDate');
  
  if (timeEl) {
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    timeEl.textContent = `${hours}:${minutes}:${seconds}`;
  }
  
  if (dateEl) {
    const opciones = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    dateEl.textContent = now.toLocaleDateString('es-CL', opciones);
  }
}

function bloquearCaja() {
  const overlay = document.getElementById('posLockOverlay');
  if (!overlay) return;

  try {
    sessionStorage.setItem('pos_locked', '1');
  } catch (e) {}

  overlay.style.display = 'flex';
  const passInput = document.getElementById('posLockPassword');
  if (passInput) {
    passInput.value = '';
    setTimeout(() => passInput.focus(), 150);
  }
  const errEl = document.getElementById('posLockError');
  if (errEl) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  }

  actualizarRelojBloqueo();
  if (posLockClockInterval) clearInterval(posLockClockInterval);
  posLockClockInterval = setInterval(actualizarRelojBloqueo, 1000);
}

async function desbloquearCaja(e) {
  if (e) e.preventDefault();
  
  const passInput = document.getElementById('posLockPassword');
  const btn = document.getElementById('btnPosUnlock');
  const errEl = document.getElementById('posLockError');
  const password = passInput ? passInput.value.trim() : '';

  if (!password) {
    if (errEl) {
      errEl.style.display = 'block';
      errEl.textContent = 'Por favor ingresa la contraseña o PIN.';
    }
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Verificando...';
  }
  if (errEl) errEl.style.display = 'none';

  try {
    const res = await fetch('api/desbloquear_caja.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': window.CSRF_TOKEN || ''
      },
      body: JSON.stringify({ password: password })
    });

    const data = await res.json();

    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-lock-open"></i> Desbloquear Terminal';
    }

    if (!data.success) {
      if (errEl) {
        errEl.style.display = 'block';
        errEl.textContent = data.error || 'Contraseña incorrecta.';
      }
      if (passInput) {
        passInput.select();
      }
      return;
    }

    // Desbloqueo exitoso
    try {
      sessionStorage.removeItem('pos_locked');
    } catch (e) {}

    if (posLockClockInterval) {
      clearInterval(posLockClockInterval);
      posLockClockInterval = null;
    }

    const overlay = document.getElementById('posLockOverlay');
    if (overlay) overlay.style.display = 'none';

    toast(data.mensaje || 'Caja desbloqueada correctamente.', 'success');

    // Refocar el campo de escaneo adecuado según el modo de caja
    setTimeout(() => {
      const superInput = document.getElementById('posSearchSuper');
      const normalInput = document.getElementById('posSearch');
      if (window.modoPosLayout === 'supermercado' && superInput) {
        superInput.focus();
      } else if (normalInput) {
        normalInput.focus();
      }
    }, 150);

  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-lock-open"></i> Desbloquear Terminal';
    }
    if (errEl) {
      errEl.style.display = 'block';
      errEl.textContent = 'Error de conexión con el servidor.';
    }
  }
}

