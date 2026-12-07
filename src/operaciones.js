import { db } from "./db";

function generarUUID() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function generarSiguienteFolio(prefijo, tabla) {
  const total = await tabla.count();
  return `${prefijo}-${String(total + 1).padStart(4, "0")}`;
}

/**
 * Cancela una compra o devolución con razón obligatoria.
 * No borra el registro; lo marca como CANCELADA y revierte su impacto en crédito.
 */
export async function cancelarCompraConRazon(compraId, razon, usuario) {
  const razonLimpia = (razon || "").trim();
  if (!razonLimpia) {
    throw new Error("Debes escribir una razón obligatoria para cancelar el movimiento.");
  }

  const compra = await db.compras.get(compraId);
  if (!compra) {
    throw new Error("Movimiento no encontrado.");
  }
  if (compra.cancelado || compra.estado_pago === "CANCELADA") {
    throw new Error("Este movimiento ya se encuentra cancelado.");
  }

  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);

  await db.transaction("rw", db.compras, db.proveedores, async () => {
    await db.compras.update(compraId, {
      cancelado: true,
      estado_pago: "CANCELADA",
      razon_cancelacion: razonLimpia,
      fecha_cancelacion: hoyISO,
      cancelado_por: usuario?.nombre || "Responsable",
      synced: false,
      updated_at: ahoraISO
    });

    // Revertir impacto en saldo pendiente del proveedor si aplicaba crédito
    if (
      compra.proveedor_id &&
      compra.proveedor_id !== "PROV-GENERICO" &&
      compra.condicion === "CREDITO"
    ) {
      const prov = await db.proveedores.get(compra.proveedor_id);
      if (prov) {
        const esDev = compra.tipo_movimiento === "DEVOLUCION";
        const deltaReversion = esDev ? Math.abs(compra.total || 0) : -Math.abs(compra.total || 0);
        const nuevoSaldo = Number(
          ((prov.saldo_pendiente || 0) + deltaReversion).toFixed(2)
        );
        await db.proveedores.update(compra.proveedor_id, {
          saldo_pendiente: nuevoSaldo
        });
      }
    }
  });
}

/**
 * Cancela un gasto de caja chica con razón obligatoria.
 * No borra el registro; lo marca como CANCELADA y libera su impacto en efectivo si estaba pagado.
 */
export async function cancelarGastoConRazon(gastoId, razon, usuario) {
  const razonLimpia = (razon || "").trim();
  if (!razonLimpia) {
    throw new Error("Debes escribir una razón obligatoria para cancelar el gasto.");
  }

  const gasto = await db.gastos_caja_chica.get(gastoId);
  if (!gasto) {
    throw new Error("Gasto no encontrado.");
  }
  if (gasto.cancelado || gasto.estado_pago === "CANCELADA") {
    throw new Error("Este gasto ya se encuentra cancelado.");
  }

  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);

  await db.gastos_caja_chica.update(gastoId, {
    cancelado: true,
    estado_pago: "CANCELADA",
    razon_cancelacion: razonLimpia,
    fecha_cancelacion: hoyISO,
    cancelado_por: usuario?.nombre || "Responsable",
    synced: false,
    updated_at: ahoraISO
  });
}

export async function registrarOperacionAguacate({
  usuario,
  proveedorId = "PROV-GENERICO",
  proveedorNombre = "Público en General",
  tipoMovimiento = "COMPRA",
  condicion = "CONTADO",
  metodoPago = "EFECTIVO",
  renglonesEntrada
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al responsable antes de guardar.");
  }

  const esDevolucion = tipoMovimiento === "DEVOLUCION";
  const signo = esDevolucion ? -1 : 1;

  const validos = renglonesEntrada
    .map((r) => {
      const kilosAbs = Math.abs(Number(r.kilos) || 0);
      const precioKilo = Number(r.precio_kilo) || 0;
      const kilosConSigno = Number((kilosAbs * signo).toFixed(2));
      const subtotalConSigno = Number((kilosConSigno * precioKilo).toFixed(2));

      return {
        id: generarUUID(),
        producto_id: r.producto_id || r.producto,
        producto_nombre: r.producto,
        kilos: kilosConSigno,
        precio_kilo: precioKilo,
        subtotal: subtotalConSigno
      };
    })
    .filter((r) => Math.abs(r.kilos) > 0);

  if (!proveedorNombre.trim() || validos.length === 0) {
    throw new Error("Indica el proveedor y al menos un calibre con kilos mayores a 0.");
  }

  const total = Number(
    validos.reduce((acc, item) => acc + item.subtotal, 0).toFixed(2)
  );

  const esContado = condicion === "CONTADO";
  const estadoPago = esDevolucion || esContado ? "PAGADA" : "PENDIENTE";
  const hoyISO = new Date().toISOString().slice(0, 10);
  const fechaPago = estadoPago === "PAGADA" ? hoyISO : "";

  const compraId = generarUUID();
  const prefijo = esDevolucion ? "DEV" : "CMP";
  const folio = await generarSiguienteFolio(prefijo, db.compras);

  const esGenerico =
    proveedorNombre.trim().toLowerCase() === "público en general" ||
    proveedorNombre.trim().toLowerCase() === "publico en general";

  const provFinalId = esGenerico
    ? "PROV-GENERICO"
    : proveedorId || `prov-${Date.now()}`;

  const compra = {
    id: compraId,
    folio,
    fecha: hoyISO,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    proveedor_id: provFinalId,
    proveedor_nombre: esGenerico ? "Público en General" : proveedorNombre.trim(),
    tipo_movimiento: tipoMovimiento,
    condicion,
    metodo_pago: metodoPago,
    estado_pago: estadoPago,
    fecha_pago: fechaPago,
    total,
    foto_url: "",
    synced: false,
    updated_at: new Date().toISOString()
  };

  const detalles = validos.map((d) => ({
    ...d,
    compra_id: compraId
  }));

  await db.transaction("rw", db.compras, db.detalle_compras, db.proveedores, async () => {
    await db.compras.add(compra);
    await db.detalle_compras.bulkAdd(detalles);

    const provActual = await db.proveedores.get(provFinalId);
    if (provActual && provFinalId !== "PROV-GENERICO") {
      let deltaSaldo = 0;
      if (!esDevolucion && condicion === "CREDITO") {
        deltaSaldo = Math.abs(total);
      } else if (esDevolucion && condicion === "CREDITO") {
        deltaSaldo = -Math.abs(total);
      }
      if (deltaSaldo !== 0) {
        const nuevoSaldo = Number(
          ((provActual.saldo_pendiente || 0) + deltaSaldo).toFixed(2)
        );
        await db.proveedores.update(provFinalId, { saldo_pendiente: nuevoSaldo });
      }
    }
  });

  return { compra, detalles };
}

export async function registrarGastoCajaChica({
  usuario,
  proveedorNombre = "",
  categoria,
  concepto,
  monto,
  condicion = "CONTADO",     // "CONTADO" | "CREDITO"
  metodoPago = "EFECTIVO",   // "EFECTIVO" | "TRANSFERENCIA"
  pagadoAlInstante = true
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al usuario responsable.");
  }

  const montoNum = Number(monto) || 0;
  if (!categoria || !concepto.trim() || montoNum <= 0) {
    throw new Error("Completa la categoría, el concepto y un monto mayor a 0.");
  }

  const hoyISO = new Date().toISOString().slice(0, 10);
  const esPagada = Boolean(pagadoAlInstante);
  const estadoPago = esPagada ? "PAGADA" : "PENDIENTE";

  const gasto = {
    id: generarUUID(),
    folio: await generarSiguienteFolio("GCH", db.gastos_caja_chica),
    fecha: hoyISO,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    proveedor_nombre: proveedorNombre.trim() || "Sin proveedor especificado",
    categoria,
    concepto: concepto.trim(),
    monto: Number(montoNum.toFixed(2)),
    condicion,
    metodo_pago: metodoPago,
    estado_pago: estadoPago,
    fecha_pago: esPagada ? hoyISO : "",
    foto_url: "",
    synced: false,
    updated_at: new Date().toISOString()
  };

  await db.gastos_caja_chica.add(gasto);
  return gasto;
}

export async function marcarGastoComoPagado(gastoId, fechaPagoISO = null) {
  const fechaPago = fechaPagoISO || new Date().toISOString().slice(0, 10);
  await db.gastos_caja_chica.update(gastoId, {
    estado_pago: "PAGADA",
    fecha_pago: fechaPago,
    synced: false,
    updated_at: new Date().toISOString()
  });
}

export async function registrarMovimientoEfectivo({
  usuario,
  tipo,
  concepto,
  monto
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al usuario responsable.");
  }
  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto debe ser mayor a 0.");
  }

  const mov = {
    id: generarUUID(),
    fecha: new Date().toISOString().slice(0, 10),
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    tipo,
    concepto: (concepto || tipo).trim(),
    monto: Number(montoNum.toFixed(2)),
    synced: false
  };

  await db.flujo_efectivo.add(mov);
  return mov;
}

export async function calcularEfectivoEnMano(usuarioId) {
  const flujos = await db.flujo_efectivo.toArray();
  const compras = await db.compras.toArray();
  const gastos = await db.gastos_caja_chica.toArray();

  let entradas = 0;
  for (const f of flujos) {
    if (usuarioId && f.usuario_id !== usuarioId) continue;
    if (f.tipo === "FONDO_INICIAL" || f.tipo === "VENTA_EFECTIVO") {
      entradas += Number(f.monto) || 0;
    } else if (f.tipo === "RETIRO") {
      entradas -= Number(f.monto) || 0;
    }
  }

  let salidasComprasEfectivo = 0;
  for (const c of compras) {
    if (c.cancelado || c.estado_pago === "CANCELADA") continue;
    if (usuarioId && c.usuario_id !== usuarioId) continue;
    if (c.metodo_pago === "EFECTIVO" && c.estado_pago === "PAGADA") {
      salidasComprasEfectivo += Number(c.total) || 0;
    }
  }

  let salidasGastosEfectivo = 0;
  for (const g of gastos) {
    if (g.cancelado || g.estado_pago === "CANCELADA") continue;
    if (usuarioId && g.usuario_id !== usuarioId) continue;
    if (g.metodo_pago === "EFECTIVO" && g.estado_pago === "PAGADA") {
      salidasGastosEfectivo += Number(g.monto) || 0;
    }
  }

  const disponible = entradas - salidasComprasEfectivo - salidasGastosEfectivo;
  return {
    entradas: Number(entradas.toFixed(2)),
    salidasComprasEfectivo: Number(salidasComprasEfectivo.toFixed(2)),
    salidasGastosEfectivo: Number(salidasGastosEfectivo.toFixed(2)),
    disponible: Number(disponible.toFixed(2))
  };
}

export async function marcarCompraComoPagada(compraId, fechaPagoISO = null) {
  const compra = await db.compras.get(compraId);
  if (!compra) return;

  const fechaPago = fechaPagoISO || new Date().toISOString().slice(0, 10);

  await db.transaction("rw", db.compras, db.proveedores, async () => {
    await db.compras.update(compraId, {
      estado_pago: "PAGADA",
      fecha_pago: fechaPago,
      synced: false,
      updated_at: new Date().toISOString()
    });

    if (compra.proveedor_id && compra.proveedor_id !== "PROV-GENERICO") {
      const prov = await db.proveedores.get(compra.proveedor_id);
      if (prov) {
        const nuevoSaldo = Math.max(
          0,
          Number(((prov.saldo_pendiente || 0) - Math.abs(compra.total || 0)).toFixed(2))
        );
        await db.proveedores.update(compra.proveedor_id, { saldo_pendiente: nuevoSaldo });
      }
    }
  });
}

export function construirEnlaceWhatsApp(compra, detalles, telefonoDestino = "") {
  const lineas = detalles
    .map(
      (d) =>
        `• ${d.producto_nombre}: ${d.kilos} kg x $${Number(d.precio_kilo).toFixed(2)} = $${Number(d.subtotal).toFixed(2)}`
    )
    .join("\n");

  const texto = [
    `*${compra.tipo_movimiento === "DEVOLUCION" ? "DEVOLUCIÓN" : "NOTA DE COMPRA"} ${compra.folio}*`,
    `Fecha: ${compra.fecha} | Responsable: ${compra.usuario_nombre}`,
    `Proveedor: ${compra.proveedor_nombre} | ${compra.condicion}`,
    `----------------------------------`,
    lineas,
    `----------------------------------`,
    `*TOTAL: $${Number(compra.total).toFixed(2)}*`,
    `Método: ${compra.metodo_pago} | Estado: ${compra.estado_pago}`
  ].join("\n");

  const numeroLimpio = telefonoDestino.replace(/\D/g, "");
  const baseUrl = numeroLimpio
    ? `https://wa.me/${numeroLimpio}`
    : "https://wa.me/";

  return `${baseUrl}?text=${encodeURIComponent(texto)}`;
}

export function validarFechaOperacion(fechaOperacion, motivoRetroactivo = "") {
  const hoyISO = new Date().toISOString().slice(0, 10);
  const fechaFinal = (fechaOperacion || hoyISO).trim();

  if (fechaFinal > hoyISO) {
    throw new Error("No se permiten fechas futuras.");
  }

  const esRetroactivo = fechaFinal < hoyISO;
  if (esRetroactivo && !String(motivoRetroactivo).trim()) {
    throw new Error("Para movimientos con fecha pasada, el motivo es obligatorio.");
  }

  return {
  fecha: fechaFinal,
  fecha_captura: new Date().toISOString(),
  es_retroactivo: esRetroactivo,
  motivo_retroactivo: esRetroactivo ? String(motivoRetroactivo).trim() : "",
  estado_revision_admin: esRetroactivo ? "PENDIENTE_REVISION_ADMIN" : "APROBADO"
  };
}

export async function marcarFacturaRecibida(tipo, id, folioFactura = "") {
  const tabla = tipo === "compra" ? db.compras : db.gastos_caja_chica;
  await tabla.update(id, {
    estado_factura: "FACTURADA",
    folio_factura: String(folioFactura || "").trim(),
    synced: false,
    updated_at: new Date().toISOString()
  });
}

export async function aprobarMovimientoRetroactivo(tablaNombre, id) {
  const tabla = tablaNombre === "gastos_caja_chica" ? db.gastos_caja_chica : db.compras;
  await tabla.update(id, {
    estado_revision_admin: "APROBADO",
    synced: false,
    updated_at: new Date().toISOString()
  });
}