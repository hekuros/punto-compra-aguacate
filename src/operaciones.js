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

export function validarFechaOperacion(fechaOperacion, motivoRetroactivo = "") {
  const hoyISO = new Date().toISOString().slice(0, 10);
  const fechaFinal = String(fechaOperacion || hoyISO).trim();

  if (fechaFinal > hoyISO) {
    throw new Error("No se permiten fechas futuras.");
  }

  const esRetroactivo = fechaFinal < hoyISO;
  if (esRetroactivo && !String(motivoRetroactivo || "").trim()) {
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

export async function autenticarUsuarioPorPin(usuarioId, pinIngresado) {
  if (!usuarioId) {
    throw new Error("Selecciona un usuario.");
  }
  const usuario = await db.usuarios.get(usuarioId);
  if (!usuario || usuario.activo === false) {
    throw new Error("Usuario no encontrado o inactivo.");
  }
  const pinLimpio = String(pinIngresado || "").trim();
  if (!pinLimpio || String(usuario.pin || "").trim() !== pinLimpio) {
    throw new Error("PIN incorrecto. Verifica tu clave de acceso.");
  }
  return usuario;
}

export async function obtenerOCrearProveedor({ nombre, telefono_wa = "" }) {
  const nombreLimpio = String(nombre || "").trim();
  if (!nombreLimpio) {
    throw new Error("Escribe el nombre del proveedor.");
  }

  const telLimpio = String(telefono_wa || "").trim();
  const normalizado = nombreLimpio.toLowerCase();

  if (
    normalizado === "público en general" ||
    normalizado === "publico en general"
  ) {
    const generico = await db.proveedores.get("PROV-GENERICO");
    if (generico) return generico;
  }

  const todos = await db.proveedores.toArray();
  const existente = todos.find(
    (p) =>
      p.activo !== false &&
      String(p.nombre || "").trim().toLowerCase() === normalizado
  );

  if (existente) {
    if (telLimpio && existente.telefono_wa !== telLimpio) {
      await db.proveedores.update(existente.id, {
        telefono_wa: telLimpio,
        synced: false,
        updated_at: new Date().toISOString()
      });
      return { ...existente, telefono_wa: telLimpio };
    }
    return existente;
  }

  const nuevo = {
    id: `prov-${generarUUID()}`,
    nombre: nombreLimpio,
    telefono_wa: telLimpio,
    dias_credito: 0,
    saldo_pendiente: 0,
    saldo_a_favor: 0,
    saldo_por_reembolsar: 0,
    activo: true,
    fusionado_en_id: null,
    synced: false,
    updated_at: new Date().toISOString()
  };

  await db.proveedores.add(nuevo);
  return nuevo;
}

const CONCEPTOS_GASTO_BASE = [
  { id: "cg-flete", nombre: "Flete y maniobras", categoria: "TRANSPORTE", cuenta_contable: "6105-01" },
  { id: "cg-combustible", nombre: "Combustible / gasolina", categoria: "TRANSPORTE", cuenta_contable: "6105-02" },
  { id: "cg-empaque", nombre: "Cajas / tarimas / empaque", categoria: "INSUMOS", cuenta_contable: "6110-01" },
  { id: "cg-comidas", nombre: "Comidas y viáticos de campo", categoria: "VIATICOS", cuenta_contable: "6115-01" },
  { id: "cg-mantenimiento", nombre: "Refacciones y mantenimiento", categoria: "MANTENIMIENTO", cuenta_contable: "6120-01" },
  { id: "cg-papeleria", nombre: "Papelería y báscula", categoria: "OPERACION", cuenta_contable: "6125-01" }
];

export async function asegurarCatalogoConceptosGasto() {
  if (!db.conceptos_gasto) return [];
  const existentes = await db.conceptos_gasto.toArray();
  if (existentes.length === 0) {
    const ahora = new Date().toISOString();
    const iniciales = CONCEPTOS_GASTO_BASE.map((c) => ({
      ...c,
      activo: true,
      synced: false,
      updated_at: ahora
    }));
    await db.conceptos_gasto.bulkAdd(iniciales);
    return iniciales;
  }
  return existentes;
}

export async function guardarConceptoGasto({
  id = null,
  nombre,
  categoria = "GENERAL",
  cuenta_contable = "",
  activo = true
}) {
  if (!db.conceptos_gasto) {
    throw new Error("La tabla conceptos_gasto no está disponible en Dexie.");
  }
  const nombreLimpio = String(nombre || "").trim();
  if (!nombreLimpio) {
    throw new Error("Indica el nombre del concepto de gasto.");
  }

  const ahora = new Date().toISOString();
  const registro = {
    id: id || `cg-${generarUUID().slice(0, 8)}`,
    nombre: nombreLimpio,
    categoria: String(categoria || "GENERAL").trim().toUpperCase(),
    cuenta_contable: String(cuenta_contable || "").trim(),
    activo: Boolean(activo),
    synced: false,
    updated_at: ahora
  };

  await db.conceptos_gasto.put(registro);
  return registro;
}

export async function recalcularEstadoDocumento(tipoReferencia, referenciaId) {
  const esCompra = tipoReferencia === "COMPRA";
  const tablaDoc = esCompra ? db.compras : db.gastos_caja_chica;
  const doc = await tablaDoc.get(referenciaId);
  if (!doc) return null;

  if (doc.cancelado || doc.estado_pago === "CANCELADA") {
    return doc;
  }

  const totalDoc = Math.abs(
    Number(esCompra ? doc.total : doc.monto) || 0
  );

  let sumaAbonos = 0;
  if (db.pagos_abonos) {
    const abonos = await db.pagos_abonos
      .where("referencia_id")
      .equals(referenciaId)
      .toArray();
    sumaAbonos = abonos
      .filter(
        (a) =>
          (a.tipo_referencia || "COMPRA") === tipoReferencia &&
          !a.anulado
      )
      .reduce((acc, a) => {
        const aplicado =
          a.monto_aplicado_documento !== undefined
            ? Number(a.monto_aplicado_documento) || 0
            : Number(a.monto) || 0;
        return acc + aplicado;
      }, 0);
  }

  let sumaAplicacionesSaldo = 0;
  if (db.movimientos_proveedor) {
    const movs = await db.movimientos_proveedor
      .where("referencia_id")
      .equals(referenciaId)
      .toArray();
    sumaAplicacionesSaldo = movs
      .filter((m) => m.tipo_movimiento === "APLICACION_SALDO")
      .reduce((acc, m) => acc + Math.abs(Number(m.monto) || 0), 0);
  }

  const pagadoTotal = Number(
    Math.min(totalDoc, sumaAbonos + sumaAplicacionesSaldo).toFixed(2)
  );
  const saldoPendiente = Number(
    Math.max(0, totalDoc - pagadoTotal).toFixed(2)
  );

  let nuevoEstado = "PENDIENTE";
  if (saldoPendiente <= 0.01 && totalDoc > 0) {
    nuevoEstado = "PAGADA";
  } else if (pagadoTotal > 0) {
    nuevoEstado = "PARCIAL";
  }

  const fechaUltimoPago =
    nuevoEstado === "PAGADA"
      ? doc.fecha_pago || new Date().toISOString().slice(0, 10)
      : doc.fecha_pago || "";

  const ahoraISO = new Date().toISOString();
  await tablaDoc.update(referenciaId, {
    monto_pagado: pagadoTotal,
    saldo_pendiente: saldoPendiente,
    estado_pago: nuevoEstado,
    fecha_pago: fechaUltimoPago,
    synced: false,
    updated_at: ahoraISO
  });

  return {
    ...doc,
    monto_pagado: pagadoTotal,
    saldo_pendiente: saldoPendiente,
    estado_pago: nuevoEstado,
    fecha_pago: fechaUltimoPago,
    synced: false,
    updated_at: ahoraISO
  };
}

export async function registrarAbonoParcial({
  usuario,
  tipoReferencia = "COMPRA",
  referenciaId,
  monto,
  fechaPago,
  metodoPago = "EFECTIVO",
  referenciaPago = "",
  notas = ""
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al responsable antes de registrar el abono.");
  }
  if (!db.pagos_abonos) {
    throw new Error("La tabla pagos_abonos no está disponible en Dexie.");
  }

  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto del abono debe ser mayor a 0.");
  }

  const esCompra = tipoReferencia === "COMPRA";
  const tablaDoc = esCompra ? db.compras : db.gastos_caja_chica;
  const doc = await tablaDoc.get(referenciaId);
  if (!doc) {
    throw new Error("Documento no encontrado para registrar el abono.");
  }
  if (doc.cancelado || doc.estado_pago === "CANCELADA") {
    throw new Error("No se pueden registrar abonos a un documento cancelado.");
  }

  const totalDoc = Math.abs(Number(esCompra ? doc.total : doc.monto) || 0);
  const pagadoAnterior = Number(doc.monto_pagado) || 0;
  const saldoAnterior =
    doc.saldo_pendiente !== undefined
      ? Math.max(0, Number(doc.saldo_pendiente) || 0)
      : Math.max(0, Number((totalDoc - pagadoAnterior).toFixed(2)));

  const montoRedondeado = Number(montoNum.toFixed(2));
  const montoAplicado = Number(Math.min(montoRedondeado, saldoAnterior).toFixed(2));
  const excedente = Number(Math.max(0, montoRedondeado - saldoAnterior).toFixed(2));

  const datosFecha = validarFechaOperacion(fechaPago);
  const ahoraISO = new Date().toISOString();
  const metodoFinal = String(metodoPago || "EFECTIVO").toUpperCase();
  const abonoId = `abn-${generarUUID()}`;

  const abono = {
    id: abonoId,
    referencia_id: referenciaId,
    tipo_referencia: tipoReferencia,
    folio_origen: doc.folio || "",
    proveedor_id: doc.proveedor_id || null,
    proveedor_nombre: doc.proveedor_nombre || "",
    monto: montoRedondeado,
    monto_aplicado_documento: montoAplicado,
    excedente_generado: excedente,
    fecha_pago: datosFecha.fecha,
    metodo_pago: metodoFinal,
    referencia_pago: String(referenciaPago || "").trim(),
    notas: String(notas || "").trim(),
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    anulado: false,
    synced: false,
    updated_at: ahoraISO
  };

  let movimientoExcedente = null;

  await db.transaction(
    "rw",
    tablaDoc,
    db.pagos_abonos,
    db.movimientos_proveedor,
    db.proveedores,
    db.flujo_efectivo,
    async () => {
      await db.pagos_abonos.add(abono);

      if (metodoFinal === "EFECTIVO" && db.flujo_efectivo) {
        await db.flujo_efectivo.add({
          id: generarUUID(),
          fecha: datosFecha.fecha,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre,
          tipo: "ABONO_EFECTIVO",
          referencia_id: abonoId,
          tipo_referencia: "PAGO_ABONO",
          concepto: `Abono ${doc.folio || referenciaId} (${doc.proveedor_nombre || ""})`.trim(),
          monto: montoRedondeado,
          synced: false,
          updated_at: ahoraISO
        });
      }

      if (
        excedente > 0 &&
        doc.proveedor_id &&
        doc.proveedor_id !== "PROV-GENERICO" &&
        db.movimientos_proveedor &&
        db.proveedores
      ) {
        const prov = await db.proveedores.get(doc.proveedor_id);
        if (prov) {
          const explicacion = (
            String(notas || "").trim() ||
            `Excedente de $${excedente.toFixed(2)} por pago de $${montoRedondeado.toFixed(2)} sobre saldo de $${saldoAnterior.toFixed(2)} en ${doc.folio || referenciaId} (${metodoFinal}).`
          );

          movimientoExcedente = {
            id: `mprov-${generarUUID()}`,
            proveedor_id: prov.id,
            proveedor_nombre: prov.nombre,
            tipo_movimiento: "EXCEDENTE_PAGO",
            monto: excedente,
            fecha: datosFecha.fecha,
            metodo_pago: metodoFinal,
            referencia_id: abonoId,
            tipo_referencia: tipoReferencia,
            folio_origen: doc.folio || "",
            motivo: explicacion,
            notas: explicacion,
            usuario_id: usuario.id,
            usuario_nombre: usuario.nombre,
            synced: false,
            updated_at: ahoraISO
          };

          await db.movimientos_proveedor.add(movimientoExcedente);

          const nuevoSaldoAFavor = Number(
            ((Number(prov.saldo_a_favor) || 0) + excedente).toFixed(2)
          );
          const nuevoSaldoPendienteProv = esCompra
            ? Math.max(
                0,
                Number(((Number(prov.saldo_pendiente) || 0) - montoAplicado).toFixed(2))
              )
            : Number(prov.saldo_pendiente) || 0;

          await db.proveedores.update(prov.id, {
            saldo_a_favor: nuevoSaldoAFavor,
            saldo_pendiente: nuevoSaldoPendienteProv,
            synced: false,
            updated_at: ahoraISO
          });
        }
      } else if (
        esCompra &&
        doc.proveedor_id &&
        doc.proveedor_id !== "PROV-GENERICO" &&
        db.proveedores
      ) {
        const prov = await db.proveedores.get(doc.proveedor_id);
        if (prov) {
          const nuevoSaldoProv = Math.max(
            0,
            Number(((Number(prov.saldo_pendiente) || 0) - montoAplicado).toFixed(2))
          );
          await db.proveedores.update(doc.proveedor_id, {
            saldo_pendiente: nuevoSaldoProv,
            synced: false,
            updated_at: ahoraISO
          });
        }
      }
    }
  );

  const docActualizado = await recalcularEstadoDocumento(
    tipoReferencia,
    referenciaId
  );

  return {
    abono,
    documento: docActualizado,
    excedente,
    movimientoExcedente
  };
}

export async function registrarAbonoConExcedente(params) {
  return registrarAbonoParcial({
    ...params,
    monto: params.monto ?? params.montoAbono,
    fechaPago: params.fechaPago ?? params.fechaPagoISO
  });
}

export async function registrarMovimientoProveedor({
  usuario,
  proveedorId,
  tipoMovimiento, // 'ANTICIPO' | 'EXCEDENTE_PAGO'
  monto,
  fechaOperacion,
  metodoPago = "EFECTIVO",
  referenciaId = null,
  folioOrigen = "",
  motivo = "",
  notas = "",
  descontarDeCaja = true
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al responsable.");
  }
  if (!db.movimientos_proveedor || !db.proveedores) {
    throw new Error("Las tablas de movimientos de proveedor no están disponibles.");
  }

  const tipoValido = ["ANTICIPO", "EXCEDENTE_PAGO"].includes(tipoMovimiento);
  if (!tipoValido) {
    throw new Error("Tipo de movimiento de proveedor no válido.");
  }

  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto debe ser mayor a 0.");
  }

  const prov = await db.proveedores.get(proveedorId);
  if (!prov) {
    throw new Error("Proveedor no encontrado.");
  }

  const datosFecha = validarFechaOperacion(fechaOperacion);
  const ahoraISO = new Date().toISOString();
  const metodoFinal = String(metodoPago || "EFECTIVO").toUpperCase();
  const montoRedondeado = Number(montoNum.toFixed(2));
  const explicacion = (
    String(motivo || notas || "").trim() ||
    `${tipoMovimiento === "ANTICIPO" ? "Anticipo" : "Excedente de pago"} a ${prov.nombre} (${metodoFinal}).`
  );

  const mov = {
    id: `mprov-${generarUUID()}`,
    proveedor_id: prov.id,
    proveedor_nombre: prov.nombre,
    tipo_movimiento: tipoMovimiento,
    monto: montoRedondeado,
    fecha: datosFecha.fecha,
    metodo_pago: metodoFinal,
    referencia_id: referenciaId,
    folio_origen: String(folioOrigen || "").trim(),
    motivo: explicacion,
    notas: explicacion,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    synced: false,
    updated_at: ahoraISO
  };

  const nuevoSaldoAFavor = Number(
    ((Number(prov.saldo_a_favor) || 0) + montoRedondeado).toFixed(2)
  );

  await db.transaction(
    "rw",
    db.movimientos_proveedor,
    db.proveedores,
    db.flujo_efectivo,
    async () => {
      await db.movimientos_proveedor.add(mov);
      await db.proveedores.update(prov.id, {
        saldo_a_favor: nuevoSaldoAFavor,
        synced: false,
        updated_at: ahoraISO
      });

      if (descontarDeCaja && metodoFinal === "EFECTIVO" && db.flujo_efectivo) {
        await db.flujo_efectivo.add({
          id: generarUUID(),
          fecha: datosFecha.fecha,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre,
          tipo: tipoMovimiento === "ANTICIPO" ? "ANTICIPO_PROVEEDOR" : "EXCEDENTE_PAGO",
          referencia_id: mov.id,
          tipo_referencia: "MOVIMIENTO_PROVEEDOR",
          concepto: `${tipoMovimiento === "ANTICIPO" ? "Anticipo" : "Excedente"} a ${prov.nombre} — ${explicacion}`,
          monto: montoRedondeado,
          synced: false,
          updated_at: ahoraISO
        });
      }
    }
  );

  return { movimiento: mov, saldo_a_favor: nuevoSaldoAFavor };
}

export async function aplicarSaldoAFavorProveedor({
  usuario,
  proveedorId,
  tipoReferencia = "COMPRA",
  referenciaId,
  montoAplicar,
  fechaOperacion,
  notas = ""
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al responsable.");
  }
  if (!db.movimientos_proveedor || !db.proveedores) {
    throw new Error("Las tablas de saldo a favor no están disponibles.");
  }

  const prov = await db.proveedores.get(proveedorId);
  if (!prov) {
    throw new Error("Proveedor no encontrado.");
  }

  const disponibleFavor = Number(prov.saldo_a_favor || 0);
  if (disponibleFavor <= 0) {
    throw new Error("El proveedor no cuenta con saldo a favor disponible.");
  }

  const esCompra = tipoReferencia === "COMPRA";
  const doc = await (esCompra ? db.compras : db.gastos_caja_chica).get(
    referenciaId
  );
  if (!doc) {
    throw new Error("Documento destino no encontrado.");
  }

  const totalDoc = Math.abs(
    Number(esCompra ? doc.total : doc.monto) || 0
  );
  const saldoDocActual =
    doc.saldo_pendiente !== undefined
      ? Number(doc.saldo_pendiente)
      : doc.estado_pago === "PAGADA"
      ? 0
      : totalDoc;

  if (saldoDocActual <= 0) {
    throw new Error("El documento ya no tiene saldo pendiente.");
  }

  const montoDeseado = Number(montoAplicar) || saldoDocActual;
  const montoFinal = Number(
    Math.min(disponibleFavor, saldoDocActual, montoDeseado).toFixed(2)
  );
  if (montoFinal <= 0) {
    throw new Error("El monto a aplicar debe ser mayor a 0.");
  }

  const datosFecha = validarFechaOperacion(fechaOperacion);
  const ahoraISO = new Date().toISOString();
  const explicacion = (
    String(notas || "").trim() ||
    `Aplicación de $${montoFinal.toFixed(2)} de saldo a favor a ${doc.folio || referenciaId}.`
  );

  const aplicacion = {
    id: `mprov-${generarUUID()}`,
    proveedor_id: prov.id,
    proveedor_nombre: prov.nombre,
    tipo_movimiento: "APLICACION_SALDO",
    monto: -montoFinal,
    fecha: datosFecha.fecha,
    metodo_pago: "SALDO_A_FAVOR",
    referencia_id: referenciaId,
    tipo_referencia: tipoReferencia,
    folio_origen: doc.folio || "",
    motivo: explicacion,
    notas: explicacion,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    synced: false,
    updated_at: ahoraISO
  };

  const nuevoSaldoFavor = Number((disponibleFavor - montoFinal).toFixed(2));
  const nuevoSaldoPendienteProv = Math.max(
    0,
    Number(((prov.saldo_pendiente || 0) - montoFinal).toFixed(2))
  );

  await db.transaction(
    "rw",
    db.movimientos_proveedor,
    db.proveedores,
    async () => {
      await db.movimientos_proveedor.add(aplicacion);
      await db.proveedores.update(prov.id, {
        saldo_a_favor: nuevoSaldoFavor,
        saldo_pendiente: nuevoSaldoPendienteProv,
        synced: false,
        updated_at: ahoraISO
      });
    }
  );

  const docActualizado = await recalcularEstadoDocumento(
    tipoReferencia,
    referenciaId
  );

  return {
    aplicacion,
    montoAplicado: montoFinal,
    saldo_a_favor: nuevoSaldoFavor,
    documento: docActualizado
  };
}

export async function registrarDevolucionProveedor({
  usuario,
  proveedorId,
  montoRecibido,
  fechaOperacion,
  metodoPago = "EFECTIVO",
  referenciaOrigenId = "",
  motivo = ""
}) {
  if (!usuario?.id) throw new Error("Debes identificar al usuario responsable.");
  const montoNum = Number(montoRecibido) || 0;
  if (montoNum <= 0) throw new Error("El monto devuelto debe ser mayor a 0.");

  const prov = await db.proveedores.get(proveedorId);
  if (!prov || proveedorId === "PROV-GENERICO") {
    throw new Error("Selecciona un proveedor válido.");
  }

  const saldoFavorDisp = Math.max(0, Number(prov.saldo_a_favor) || 0);
  if (saldoFavorDisp <= 0) {
    throw new Error("El proveedor no tiene saldo a favor registrado para devolver.");
  }

  const aplicadoASaldoFavor = Number(Math.min(montoNum, saldoFavorDisp).toFixed(2));
  const sobrantePorReembolsar = Number(Math.max(0, montoNum - saldoFavorDisp).toFixed(2));
  const ahoraISO = new Date().toISOString();
  const fecha = fechaOperacion || ahoraISO.slice(0, 10);
  const metodoFinal = String(metodoPago || "EFECTIVO").toUpperCase();
  const movId = generarUUID();

  const explicacion = (
    String(motivo || "").trim() ||
    `Devolución de saldo a favor por ${metodoFinal}: recibido $${montoNum.toFixed(2)} (aplicado a saldo a favor $${aplicadoASaldoFavor.toFixed(2)}${sobrantePorReembolsar > 0 ? `, sobrante por reembolsar $${sobrantePorReembolsar.toFixed(2)}` : ""}).`
  );

  await db.transaction(
    "rw",
    db.proveedores,
    db.movimientos_proveedor,
    db.flujo_efectivo,
    async () => {
      await db.movimientos_proveedor.add({
        id: movId,
        proveedor_id: prov.id,
        proveedor_nombre: prov.nombre,
        tipo_movimiento: "DEVOLUCION_SALDO_A_FAVOR",
        monto: montoNum,
        monto_aplicado_favor: aplicadoASaldoFavor,
        sobrante_reembolsar: sobrantePorReembolsar,
        fecha,
        metodo_pago: metodoFinal,
        referencia_id: referenciaOrigenId || prov.id,
        tipo_referencia: "SALDO_A_FAVOR",
        motivo: explicacion,
        notas: explicacion,
        usuario_id: usuario.id,
        usuario_nombre: usuario.nombre,
        synced: false,
        updated_at: ahoraISO
      });

      const nuevoSaldoFavor = Number((saldoFavorDisp - aplicadoASaldoFavor).toFixed(2));
      const actualReembolsar = Number(prov.saldo_por_reembolsar) || 0;
      const nuevoPorReembolsar = Number((actualReembolsar + sobrantePorReembolsar).toFixed(2));

      await db.proveedores.update(prov.id, {
        saldo_a_favor: nuevoSaldoFavor,
        saldo_por_reembolsar: nuevoPorReembolsar,
        synced: false,
        updated_at: ahoraISO
      });

      if (sobrantePorReembolsar > 0) {
        const expSobrante = `Sobrante de $${sobrantePorReembolsar.toFixed(2)} por devolución de $${montoNum.toFixed(2)} sobre saldo a favor de $${saldoFavorDisp.toFixed(2)} (${prov.nombre}). Pendiente de reembolsar al proveedor.`;
        await db.movimientos_proveedor.add({
          id: generarUUID(),
          proveedor_id: prov.id,
          proveedor_nombre: prov.nombre,
          tipo_movimiento: "SOBRANTE_POR_REEMBOLSAR",
          monto: sobrantePorReembolsar,
          fecha,
          metodo_pago: metodoFinal,
          referencia_id: movId,
          tipo_referencia: "DEVOLUCION_SALDO_A_FAVOR",
          motivo: expSobrante,
          notas: expSobrante,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre,
          synced: false,
          updated_at: ahoraISO
        });
      }

      if (metodoFinal === "EFECTIVO" && db.flujo_efectivo) {
        await db.flujo_efectivo.add({
          id: generarUUID(),
          fecha,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre,
          tipo: "DEVOLUCION_EXCEDENTE_EFECTIVO",
          referencia_id: movId,
          tipo_referencia: "DEVOLUCION_SALDO_A_FAVOR",
          concepto: `Devolución en efectivo de ${prov.nombre} — ${explicacion}`,
          monto: montoNum,
          synced: false,
          updated_at: ahoraISO
        });
      }
    }
  );

  return { movId, aplicadoASaldoFavor, sobrantePorReembolsar };
}

export async function reembolsarSobranteAProveedor({
  usuario,
  proveedorId,
  montoReembolso,
  fechaOperacion,
  metodoPago = "TRANSFERENCIA",
  referenciaSobranteId = "",
  motivo = ""
}) {
  if (!usuario?.id) throw new Error("Debes identificar al usuario responsable.");
  const montoNum = Number(montoReembolso) || 0;
  if (montoNum <= 0) throw new Error("El monto del reembolso debe ser mayor a 0.");

  const prov = await db.proveedores.get(proveedorId);
  if (!prov || proveedorId === "PROV-GENERICO") {
    throw new Error("Selecciona un proveedor válido.");
  }

  const porReembolsarActual = Math.max(0, Number(prov.saldo_por_reembolsar) || 0);
  if (montoNum > porReembolsarActual) {
    throw new Error(
      `El reembolso ($${montoNum.toFixed(2)}) supera el saldo pendiente por reembolsar ($${porReembolsarActual.toFixed(2)}).`
    );
  }

  const ahoraISO = new Date().toISOString();
  const fecha = fechaOperacion || ahoraISO.slice(0, 10);
  const metodoFinal = String(metodoPago || "TRANSFERENCIA").toUpperCase();
  const reembolsoId = generarUUID();
  const explicacion = (
    String(motivo || "").trim() ||
    `Reembolso de $${montoNum.toFixed(2)} a ${prov.nombre} por ${metodoFinal} correspondiente a devolución en exceso.`
  );

  await db.transaction(
    "rw",
    db.proveedores,
    db.movimientos_proveedor,
    db.flujo_efectivo,
    async () => {
      await db.movimientos_proveedor.add({
        id: reembolsoId,
        proveedor_id: prov.id,
        proveedor_nombre: prov.nombre,
        tipo_movimiento: "REEMBOLSO_A_PROVEEDOR",
        monto: montoNum,
        fecha,
        metodo_pago: metodoFinal,
        referencia_id: referenciaSobranteId || prov.id,
        tipo_referencia: "SOBRANTE_POR_REEMBOLSAR",
        motivo: explicacion,
        notas: explicacion,
        usuario_id: usuario.id,
        usuario_nombre: usuario.nombre,
        synced: false,
        updated_at: ahoraISO
      });

      await db.proveedores.update(prov.id, {
        saldo_por_reembolsar: Number((porReembolsarActual - montoNum).toFixed(2)),
        synced: false,
        updated_at: ahoraISO
      });

      if (metodoFinal === "EFECTIVO" && db.flujo_efectivo) {
        await db.flujo_efectivo.add({
          id: generarUUID(),
          fecha,
          usuario_id: usuario.id,
          usuario_nombre: usuario.nombre,
          tipo: "RETIRO",
          referencia_id: reembolsoId,
          tipo_referencia: "REEMBOLSO_A_PROVEEDOR",
          concepto: `Reembolso en efectivo a ${prov.nombre} — ${explicacion}`,
          monto: montoNum,
          synced: false,
          updated_at: ahoraISO
        });
      }
    }
  );

  return { reembolsoId };
}

function obtenerAyerISO(hoyISO) {
  const base = new Date(`${hoyISO}T12:00:00`);
  base.setDate(base.getDate() - 1);
  return base.toISOString().slice(0, 10);
}

export async function evaluarPermisoCancelacion(registro, usuario) {
  if (!registro) {
    return { permitido: false, motivoBloqueo: "Movimiento no encontrado." };
  }
  if (!usuario || !usuario.id) {
    return { permitido: false, motivoBloqueo: "Debes iniciar sesión." };
  }
  if (registro.cancelado || registro.estado_pago === "CANCELADA") {
    return { permitido: false, motivoBloqueo: "Este movimiento ya está cancelado." };
  }

  const hoyISO = new Date().toISOString().slice(0, 10);
  const ayerISO = obtenerAyerISO(hoyISO);
  const fechaMov = String(registro.fecha || hoyISO).slice(0, 10);
  const dentroVentana = fechaMov >= ayerISO; // Hoy o ayer

  const rol = String(usuario.rol || "comprador").toLowerCase();
  const esAdmin = rol === "admin";
  const esSupervisor = rol === "supervisor";
  const esAutor = registro.usuario_id === usuario.id;

  let alcanceSupervisor = false;
  if (esSupervisor && !esAdmin && db.usuarios) {
    const usrAutor = await db.usuarios.get(registro.usuario_id);
    alcanceSupervisor =
      registro.usuario_id === usuario.id || usrAutor?.supervisor_id === usuario.id;
  }

  if (dentroVentana) {
    if (esAdmin || alcanceSupervisor || esAutor) {
      return {
        permitido: true,
        nivel: 1,
        fueraVentana: false,
        hoyISO
      };
    }
    return {
      permitido: false,
      motivoBloqueo: "Solo el autor, su supervisor o el administrador pueden cancelar este movimiento."
    };
  }

  // Nivel 2: fecha anterior a ayer (requiere supervisor con alcance o admin)
  if (esAdmin || alcanceSupervisor) {
    return {
      permitido: true,
      nivel: 2,
      fueraVentana: true,
      hoyISO
    };
  }

  return {
    permitido: false,
    motivoBloqueo:
      "Movimiento de hace 2 días o más: requiere autorización de tu supervisor o del administrador."
  };
}

export async function cancelarCompraConRazon(compraId, razon, usuario) {
  const compra = await db.compras.get(compraId);
  const evalPermiso = await evaluarPermisoCancelacion(compra, usuario);
  if (!evalPermiso.permitido) {
    throw new Error(evalPermiso.motivoBloqueo);
  }

  const razonLimpia = String(razon || "").trim();
  if (!razonLimpia) {
    throw new Error("Debes escribir una razón obligatoria para cancelar el movimiento.");
  }
  if (evalPermiso.fueraVentana && razonLimpia.length < 15) {
    throw new Error(
      "Para movimientos de hace 2 días o más, explica el motivo con al menos 15 caracteres."
    );
  }

  if (db.pagos_abonos) {
    const abonosActivos = (await db.pagos_abonos.toArray()).filter(
      (a) =>
        !a.anulado &&
        a.referencia_id === compraId &&
        (a.tipo_referencia || "COMPRA") === "COMPRA"
    );
    if (abonosActivos.length > 0) {
      throw new Error(
        "Esta compra ya tiene abonos parciales registrados; anula o ajusta primero los abonos antes de cancelarla."
      );
    }
  }

  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);
  const rol = String(usuario?.rol || "comprador").toLowerCase();
  const requiereRevisionAdmin = evalPermiso.fueraVentana && rol !== "admin";

  await db.transaction("rw", db.compras, db.proveedores, async () => {
    await db.compras.update(compraId, {
      cancelado: true,
      estado_pago: "CANCELADA",
						estado_factura: "CANCELADA",
      razon_cancelacion: razonLimpia,
      fecha_cancelacion: hoyISO,
      cancelado_por: usuario?.nombre || "Responsable",
      cancelado_por_id: usuario?.id || null,
      cancelacion_fuera_ventana: evalPermiso.fueraVentana,
      estado_revision_admin: requiereRevisionAdmin
        ? "PENDIENTE_REVISION_ADMIN"
        : compra.estado_revision_admin,
      synced: false,
      updated_at: ahoraISO
    });

    if (
      compra.proveedor_id &&
      compra.proveedor_id !== "PROV-GENERICO" &&
      compra.condicion === "CREDITO"
    ) {
      const prov = await db.proveedores.get(compra.proveedor_id);
      if (prov) {
        const esDev = compra.tipo_movimiento === "DEVOLUCION";
        const deltaReversion = esDev
          ? Math.abs(compra.total || 0)
          : -Math.abs(compra.total || 0);
        const nuevoSaldo = Number(
          Math.max(0, (prov.saldo_pendiente || 0) + deltaReversion).toFixed(2)
        );
        await db.proveedores.update(compra.proveedor_id, {
          saldo_pendiente: nuevoSaldo,
          synced: false,
          updated_at: ahoraISO
        });
      }
    }
  });
}

export async function cancelarGastoConRazon(gastoId, razon, usuario) {
  const gasto = await db.gastos_caja_chica.get(gastoId);
  const evalPermiso = await evaluarPermisoCancelacion(gasto, usuario);
  if (!evalPermiso.permitido) {
    throw new Error(evalPermiso.motivoBloqueo);
  }

  const razonLimpia = String(razon || "").trim();
  if (!razonLimpia) {
    throw new Error("Debes escribir una razón obligatoria para cancelar el gasto.");
  }
  if (evalPermiso.fueraVentana && razonLimpia.length < 15) {
    throw new Error(
      "Para movimientos de hace 2 días o más, explica el motivo con al menos 15 caracteres."
    );
  }

  if (db.pagos_abonos) {
    const abonosActivos = (await db.pagos_abonos.toArray()).filter(
      (a) =>
        !a.anulado &&
        a.referencia_id === gastoId &&
        a.tipo_referencia === "GASTO"
    );
    if (abonosActivos.length > 0) {
      throw new Error(
        "Este gasto ya tiene abonos parciales registrados; anula o ajusta primero los abonos antes de cancelarlo."
      );
    }
  }

  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);
  const rol = String(usuario?.rol || "comprador").toLowerCase();
  const requiereRevisionAdmin = evalPermiso.fueraVentana && rol !== "admin";

  await db.gastos_caja_chica.update(gastoId, {
    cancelado: true,
    estado_pago: "CANCELADA",
				estado_factura: "CANCELADA",
    razon_cancelacion: razonLimpia,
    fecha_cancelacion: hoyISO,
    cancelado_por: usuario?.nombre || "Responsable",
    cancelado_por_id: usuario?.id || null,
    cancelacion_fuera_ventana: evalPermiso.fueraVentana,
    estado_revision_admin: requiereRevisionAdmin
      ? "PENDIENTE_REVISION_ADMIN"
      : gasto.estado_revision_admin,
    synced: false,
    updated_at: ahoraISO
  });
}

export async function registrarOperacionAguacate({
  usuario,
  proveedorId = "PROV-GENERICO",
  proveedorNombre = "Público en General",
  telefonoWa = "",
  tipoMovimiento = "COMPRA",
  condicion = "CONTADO",
  metodoPago = "EFECTIVO",
  renglonesEntrada,
  fechaOperacion,
  motivoRetroactivo = "",
  requiereFactura = false
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al responsable antes de guardar.");
  }

  const datosFecha = validarFechaOperacion(fechaOperacion, motivoRetroactivo);
  const esDevolucion = tipoMovimiento === "DEVOLUCION";
  const signo = esDevolucion ? -1 : 1;

  const prodsCatalogo = await db.productos.toArray();
  const idsValidos = new Set(prodsCatalogo.map((p) => p.id));
  const idRespaldo = idsValidos.has("prod-8")
    ? "prod-8"
    : idsValidos.has("prod-7")
    ? "prod-7"
    : prodsCatalogo[0]?.id || "prod-1";

  const validos = renglonesEntrada
    .map((r) => {
      const kilosAbs = Math.abs(Number(r.kilos) || 0);
      const precioKilo = Number(r.precio_kilo) || 0;
      const kilosConSigno = Number((kilosAbs * signo).toFixed(2));
      const subtotalConSigno = Number((kilosConSigno * precioKilo).toFixed(2));
      const pid = idsValidos.has(r.producto_id) ? r.producto_id : idRespaldo;

      return {
        id: generarUUID(),
        producto_id: pid,
        producto_nombre: r.producto,
        kilos: kilosConSigno,
        precio_kilo: precioKilo,
        subtotal: subtotalConSigno
      };
    })
    .filter((r) => Math.abs(r.kilos) > 0);

  if (!proveedorNombre.trim() || validos.length === 0) {
    throw new Error(
      "Indica el proveedor y al menos un calibre con kilos mayores a 0."
    );
  }

  const total = Number(
    validos.reduce((acc, item) => acc + item.subtotal, 0).toFixed(2)
  );

  const esContado = condicion === "CONTADO";
  const estadoPago = esDevolucion || esContado ? "PAGADA" : "PENDIENTE";
  const fechaPago = estadoPago === "PAGADA" ? datosFecha.fecha : "";
  const montoPagadoInicial = estadoPago === "PAGADA" ? Math.abs(total) : 0;
  const saldoPendienteInicial = estadoPago === "PAGADA" ? 0 : Math.abs(total);

  const compraId = generarUUID();
  const prefijo = esDevolucion ? "DEV" : "CMP";
  const folio = await generarSiguienteFolio(prefijo, db.compras);

  const proveedorRegistro = await obtenerOCrearProveedor({
    nombre: proveedorNombre,
    telefono_wa: telefonoWa
  });
  const provFinalId = proveedorRegistro.id;
  const provFinalNombre = proveedorRegistro.nombre;

  const compra = {
    id: compraId,
    folio,
    fecha: datosFecha.fecha,
    fecha_captura: datosFecha.fecha_captura,
    es_retroactivo: datosFecha.es_retroactivo,
    motivo_retroactivo: datosFecha.motivo_retroactivo,
    estado_revision_admin: datosFecha.estado_revision_admin,
    requiere_factura: Boolean(requiereFactura),
    estado_factura: requiereFactura ? "PENDIENTE_FACTURA" : "NO_REQUIERE",
    folio_factura: "",
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    proveedor_id: provFinalId,
    proveedor_nombre: provFinalNombre,
    tipo_movimiento: tipoMovimiento,
    condicion,
    metodo_pago: metodoPago || "EFECTIVO",
    estado_pago: estadoPago,
    fecha_pago: fechaPago,
    total,
    monto_pagado: montoPagadoInicial,
    saldo_pendiente: saldoPendienteInicial,
    foto_url: "",
    synced: false,
    updated_at: new Date().toISOString()
  };

  const detalles = validos.map((d) => ({
    ...d,
    compra_id: compraId
  }));

  await db.transaction(
    "rw",
    db.compras,
    db.detalle_compras,
    db.proveedores,
    async () => {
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
          await db.proveedores.update(provFinalId, {
            saldo_pendiente: nuevoSaldo
          });
        }
      }
    }
  );

  return { compra, detalles };
}

export async function registrarGastoCajaChica({
  usuario,
  proveedorNombre = "",
  categoria,
  conceptoId = null,
  cuentaContable = "",
  concepto = "",
  descripcion = "",
  monto,
  renglonesEntrada = [],
  condicion = "CONTADO",
  metodoPago = "EFECTIVO",
  pagadoAlInstante = true,
  fechaOperacion,
  motivoRetroactivo = "",
  requiereFactura = false
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al usuario responsable.");
  }

  let conceptoCatalogo = null;
  if (conceptoId && db.conceptos_gasto) {
    conceptoCatalogo = await db.conceptos_gasto.get(conceptoId);
  }

  const categoriaFinal = String(
    categoria || conceptoCatalogo?.categoria || ""
  ).trim();
  const cuentaFinal = String(
    cuentaContable || conceptoCatalogo?.cuenta_contable || ""
  ).trim();

  const renglonesNormalizados = (
    Array.isArray(renglonesEntrada) ? renglonesEntrada : []
  )
    .map((r) => {
      const cant = Number(r.cantidad) || 0;
      const precio = Number(r.precio_unitario) || 0;
      const texto = String(r.concepto || "").trim();
      return {
        id: generarUUID(),
        concepto: texto,
        concepto_id: r.concepto_id || conceptoCatalogo?.id || null,
        cuenta_contable: String(r.cuenta_contable || cuentaFinal || "").trim(),
        cantidad: cant,
        precio_unitario: precio,
        subtotal: Number((cant * precio).toFixed(2))
      };
    })
    .filter((r) => r.concepto && r.cantidad > 0 && r.subtotal > 0);

  const textoFallback = String(
    concepto || descripcion || conceptoCatalogo?.nombre || ""
  ).trim();
  const montoFallback = Number(monto) || 0;

  let detallesFinales = renglonesNormalizados;
  let totalGasto = Number(
    renglonesNormalizados
      .reduce((acc, item) => acc + item.subtotal, 0)
      .toFixed(2)
  );

  if (detallesFinales.length === 0 && textoFallback && montoFallback > 0) {
    detallesFinales = [
      {
        id: generarUUID(),
        concepto: textoFallback,
        concepto_id: conceptoCatalogo?.id || null,
        cuenta_contable: cuentaFinal,
        cantidad: 1,
        precio_unitario: Number(montoFallback.toFixed(2)),
        subtotal: Number(montoFallback.toFixed(2))
      }
    ];
    totalGasto = Number(montoFallback.toFixed(2));
  }

  if (!categoriaFinal || detallesFinales.length === 0 || totalGasto <= 0) {
    throw new Error(
      "Selecciona la categoría y agrega al menos un renglón con concepto, cantidad y precio válidos."
    );
  }

  const datosFecha = validarFechaOperacion(fechaOperacion, motivoRetroactivo);
  const esPagada = Boolean(pagadoAlInstante);
  const estadoPago = esPagada ? "PAGADA" : "PENDIENTE";
  const gastoId = generarUUID();
  const resumenConceptos = detallesFinales
    .map((d) => `${d.concepto} (${d.cantidad})`)
    .join(", ");

  const gasto = {
    id: gastoId,
    folio: await generarSiguienteFolio("GCH", db.gastos_caja_chica),
    fecha: datosFecha.fecha,
    fecha_captura: datosFecha.fecha_captura,
    es_retroactivo: datosFecha.es_retroactivo,
    motivo_retroactivo: datosFecha.motivo_retroactivo,
    estado_revision_admin: datosFecha.estado_revision_admin,
    requiere_factura: Boolean(requiereFactura),
    estado_factura: requiereFactura ? "PENDIENTE_FACTURA" : "NO_REQUIERE",
    folio_factura: "",
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    proveedor_nombre: proveedorNombre.trim() || "Sin proveedor especificado",
    categoria: categoriaFinal,
    concepto_id: conceptoCatalogo?.id || null,
    cuenta_contable: cuentaFinal,
    concepto: textoFallback || resumenConceptos,
    monto: totalGasto,
    monto_pagado: esPagada ? totalGasto : 0,
    saldo_pendiente: esPagada ? 0 : totalGasto,
    condicion,
    metodo_pago: metodoPago || "EFECTIVO",
    estado_pago: estadoPago,
    fecha_pago: esPagada ? datosFecha.fecha : "",
    foto_url: "",
    synced: false,
    updated_at: new Date().toISOString()
  };

  const detallesConId = detallesFinales.map((d) => ({
    ...d,
    gasto_id: gastoId
  }));

  await db.transaction(
    "rw",
    db.gastos_caja_chica,
    db.detalle_gastos_caja_chica,
    async () => {
      await db.gastos_caja_chica.add(gasto);
      if (db.detalle_gastos_caja_chica) {
        await db.detalle_gastos_caja_chica.bulkAdd(detallesConId);
      }
    }
  );

  return { gasto, detalles: detallesConId };
}

export async function marcarGastoComoPagado(gastoId, fechaPagoISO = null) {
  const gasto = await db.gastos_caja_chica.get(gastoId);
  if (!gasto) return;
  const fechaPago = fechaPagoISO || new Date().toISOString().slice(0, 10);
  const montoDoc = Math.abs(Number(gasto.monto) || 0);

  await db.gastos_caja_chica.update(gastoId, {
    estado_pago: "PAGADA",
    monto_pagado: montoDoc,
    saldo_pendiente: 0,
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
    synced: false,
    updated_at: new Date().toISOString()
  };

  await db.flujo_efectivo.add(mov);
  return mov;
}

export async function crearTraspasoEfectivoQR({
  usuarioOrigen,
  usuarioDestinoId,
  monto,
  concepto = "Traspaso de efectivo"
}) {
  if (!usuarioOrigen || !usuarioOrigen.id) {
    throw new Error("Debes iniciar sesión como usuario origen.");
  }
  if (!usuarioDestinoId || usuarioDestinoId === usuarioOrigen.id) {
    throw new Error("Selecciona un usuario destino distinto al tuyo.");
  }

  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto del traspaso debe ser mayor a 0.");
  }

  const destino = await db.usuarios.get(usuarioDestinoId);
  if (!destino) {
    throw new Error("Usuario destino no encontrado.");
  }

  const traspasoId = `TRP-${generarUUID().slice(0, 8).toUpperCase()}`;
  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);
  const montoRedondeado = Number(montoNum.toFixed(2));

  const movimientoSalida = {
    id: generarUUID(),
    traspaso_id: traspasoId,
    fecha: hoyISO,
    usuario_id: usuarioOrigen.id,
    usuario_nombre: usuarioOrigen.nombre,
    usuario_destino_id: destino.id,
    usuario_destino_nombre: destino.nombre,
    tipo: "TRASPASO_ENVIADO",
    estado_traspaso: "CONFIRMADO",
    concepto: `${concepto.trim() || "Traspaso"} -> ${destino.nombre}`,
    monto: montoRedondeado,
    synced: false,
    updated_at: ahoraISO
  };

  await db.flujo_efectivo.add(movimientoSalida);

  const payloadQR = JSON.stringify({
    app: "ACU-TRASPASO-V1",
    traspaso_id: traspasoId,
    origen_id: usuarioOrigen.id,
    origen_nombre: usuarioOrigen.nombre,
    destino_id: destino.id,
    destino_nombre: destino.nombre,
    monto: montoRedondeado,
    fecha: hoyISO,
    concepto: concepto.trim() || "Traspaso de efectivo"
  });

  return { traspasoId, payloadQR, movimientoSalida };
}

export async function confirmarTraspasoEfectivoQR({
  usuarioReceptor,
  rawPayload
}) {
  if (!usuarioReceptor || !usuarioReceptor.id) {
    throw new Error("Debes iniciar sesión como usuario receptor.");
  }

  let datos;
  try {
    datos = typeof rawPayload === "string" ? JSON.parse(rawPayload) : rawPayload;
  } catch {
    throw new Error("El código QR no contiene un traspaso válido.");
  }

  if (datos?.app !== "ACU-TRASPASO-V1" || !datos?.traspaso_id) {
    throw new Error("Código QR no reconocido para traspasos de caja.");
  }

  if (datos.destino_id !== usuarioReceptor.id) {
    throw new Error(
      `Este QR está dirigido a ${datos.destino_nombre || "otro usuario"}, no a ${usuarioReceptor.nombre}.`
    );
  }

  const existentes = await db.flujo_efectivo
    .where("traspaso_id")
    .equals(datos.traspaso_id)
    .toArray();

  const yaConfirmado = existentes.some(
    (m) =>
      m.tipo === "TRASPASO_RECIBIDO" && m.usuario_id === usuarioReceptor.id
  );
  if (yaConfirmado) {
    throw new Error(
      `El traspaso ${datos.traspaso_id} ya fue registrado en tu caja.`
    );
  }

  const ahoraISO = new Date().toISOString();
  const hoyISO = ahoraISO.slice(0, 10);
  const montoNum = Number(datos.monto) || 0;

  const movimientoEntrada = {
    id: generarUUID(),
    traspaso_id: datos.traspaso_id,
    fecha: hoyISO,
    usuario_id: usuarioReceptor.id,
    usuario_nombre: usuarioReceptor.nombre,
    usuario_origen_id: datos.origen_id,
    usuario_origen_nombre: datos.origen_nombre,
    tipo: "TRASPASO_RECIBIDO",
    estado_traspaso: "CONFIRMADO",
    concepto: `${datos.concepto || "Traspaso"} <- ${datos.origen_nombre}`,
    monto: Number(montoNum.toFixed(2)),
    synced: false,
    updated_at: ahoraISO
  };

  await db.flujo_efectivo.add(movimientoEntrada);
  return movimientoEntrada;
}

export async function calcularEfectivoEnMano(usuarioId) {
  const flujos = await db.flujo_efectivo.toArray();
  const compras = await db.compras.toArray();
  const gastos = await db.gastos_caja_chica.toArray();
  const abonos = db.pagos_abonos ? await db.pagos_abonos.toArray() : [];

  let entradas = 0;
  let traspasosRecibidos = 0;
  let traspasosEnviados = 0;
  let salidasAnticiposExcedentes = 0;

  for (const f of flujos) {
    if (usuarioId && f.usuario_id !== usuarioId) continue;
    const monto = Number(f.monto) || 0;
    if (
  f.tipo === "FONDO_INICIAL" ||
  f.tipo === "VENTA_EFECTIVO" ||
  f.tipo === "DEVOLUCION_EXCEDENTE_EFECTIVO" ||
  f.tipo === "ABONO_EFECTIVO" ||
  f.tipo === "RETIRO_PDV" ||
  f.tipo === "RECEPCION_CAJA_GENERAL"
) {
  entradas += monto;
} else if (f.tipo === "TRASPASO_RECIBIDO") {
      traspasosRecibidos += monto;
    } else if (f.tipo === "TRASPASO_ENVIADO") {
      traspasosEnviados += monto;
    } else if (f.tipo === "RETIRO") {
      entradas -= monto;
    } else if (
      f.tipo === "ANTICIPO_PROVEEDOR" ||
      f.tipo === "EXCEDENTE_PAGO"
    ) {
      salidasAnticiposExcedentes += monto;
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

  let salidasAbonosEfectivo = 0;
  for (const a of abonos) {
    if (a.anulado) continue;
    if (usuarioId && a.usuario_id !== usuarioId) continue;
    if ((a.metodo_pago || "EFECTIVO") === "EFECTIVO") {
      salidasAbonosEfectivo += Number(a.monto) || 0;
    }
  }

  const disponible =
    entradas +
    traspasosRecibidos -
    traspasosEnviados -
    salidasComprasEfectivo -
    salidasGastosEfectivo -
    salidasAbonosEfectivo -
    salidasAnticiposExcedentes;

  return {
    entradas: Number(entradas.toFixed(2)),
    traspasosRecibidos: Number(traspasosRecibidos.toFixed(2)),
    traspasosEnviados: Number(traspasosEnviados.toFixed(2)),
    salidasComprasEfectivo: Number(salidasComprasEfectivo.toFixed(2)),
    salidasGastosEfectivo: Number(salidasGastosEfectivo.toFixed(2)),
    salidasAbonosEfectivo: Number(salidasAbonosEfectivo.toFixed(2)),
    salidasAnticiposExcedentes: Number(salidasAnticiposExcedentes.toFixed(2)),
    disponible: Number(disponible.toFixed(2))
  };
}

export async function marcarCompraComoPagada(compraId, fechaPagoISO = null) {
  const compra = await db.compras.get(compraId);
  if (!compra) return;

  const fechaPago = fechaPagoISO || new Date().toISOString().slice(0, 10);
  const totalAbs = Math.abs(Number(compra.total) || 0);
  const pendienteActual =
    compra.saldo_pendiente !== undefined
      ? Number(compra.saldo_pendiente)
      : totalAbs;

  await db.transaction("rw", db.compras, db.proveedores, async () => {
    await db.compras.update(compraId, {
      estado_pago: "PAGADA",
      monto_pagado: totalAbs,
      saldo_pendiente: 0,
      fecha_pago: fechaPago,
      synced: false,
      updated_at: new Date().toISOString()
    });

    if (compra.proveedor_id && compra.proveedor_id !== "PROV-GENERICO") {
      const prov = await db.proveedores.get(compra.proveedor_id);
      if (prov) {
        const nuevoSaldo = Math.max(
          0,
          Number(((prov.saldo_pendiente || 0) - pendienteActual).toFixed(2))
        );
        await db.proveedores.update(compra.proveedor_id, {
          saldo_pendiente: nuevoSaldo
        });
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
  const tabla =
    tablaNombre === "gastos_caja_chica" ? db.gastos_caja_chica : db.compras;
  await tabla.update(id, {
    estado_revision_admin: "APROBADO",
    synced: false,
    updated_at: new Date().toISOString()
  });
}

export async function fusionarProveedores({
  proveedorOrigenId,
  proveedorDestinoId,
  usuario
}) {
  if (!proveedorOrigenId || !proveedorDestinoId) {
    throw new Error("Selecciona el proveedor origen y el proveedor destino.");
  }
  if (proveedorOrigenId === proveedorDestinoId) {
    throw new Error("El proveedor origen y el destino deben ser distintos.");
  }

  const origen = await db.proveedores.get(proveedorOrigenId);
  const destino = await db.proveedores.get(proveedorDestinoId);
  if (!origen || !destino) {
    throw new Error("No se encontraron ambos proveedores.");
  }

  const ahoraISO = new Date().toISOString();

  await db.transaction(
    "rw",
    db.proveedores,
    db.compras,
    db.pagos_abonos,
    db.movimientos_proveedor,
    db.fusiones_proveedores,
    async () => {
      const comprasOrigen = await db.compras
        .where("proveedor_id")
        .equals(origen.id)
        .toArray();
      for (const c of comprasOrigen) {
        await db.compras.update(c.id, {
          proveedor_id: destino.id,
          proveedor_nombre: destino.nombre,
          synced: false,
          updated_at: ahoraISO
        });
      }

      if (db.pagos_abonos) {
        const abonosOrigen = await db.pagos_abonos
          .where("proveedor_id")
          .equals(origen.id)
          .toArray();
        for (const a of abonosOrigen) {
          await db.pagos_abonos.update(a.id, {
            proveedor_id: destino.id,
            synced: false,
            updated_at: ahoraISO
          });
        }
      }

      if (db.movimientos_proveedor) {
        const movsOrigen = await db.movimientos_proveedor
          .where("proveedor_id")
          .equals(origen.id)
          .toArray();
        for (const m of movsOrigen) {
          await db.movimientos_proveedor.update(m.id, {
            proveedor_id: destino.id,
            proveedor_nombre: destino.nombre,
            synced: false,
            updated_at: ahoraISO
          });
        }
      }

      const saldoPendienteTotal = Number(
        ((destino.saldo_pendiente || 0) + (origen.saldo_pendiente || 0)).toFixed(2)
      );
      const saldoFavorTotal = Number(
        ((destino.saldo_a_favor || 0) + (origen.saldo_a_favor || 0)).toFixed(2)
      );
      const saldoReembolsarTotal = Number(
        ((destino.saldo_por_reembolsar || 0) + (origen.saldo_por_reembolsar || 0)).toFixed(2)
      );

      await db.proveedores.update(destino.id, {
        saldo_pendiente: saldoPendienteTotal,
        saldo_a_favor: saldoFavorTotal,
        saldo_por_reembolsar: saldoReembolsarTotal,
        synced: false,
        updated_at: ahoraISO
      });

      await db.proveedores.update(origen.id, {
        activo: false,
        fusionado_en_id: destino.id,
        saldo_pendiente: 0,
        saldo_a_favor: 0,
        saldo_por_reembolsar: 0,
        synced: false,
        updated_at: ahoraISO
      });

      if (db.fusiones_proveedores) {
        await db.fusiones_proveedores.add({
          id: `fus-${generarUUID()}`,
          proveedor_origen_id: origen.id,
          proveedor_origen_nombre: origen.nombre,
          proveedor_destino_id: destino.id,
          proveedor_destino_nombre: destino.nombre,
          ejecutado_por: usuario?.nombre || "Admin",
          created_at: ahoraISO
        });
      }
    }
  );

  return { origen, destino };
}

export async function registrarRetiroDesdePDV({
  usuario,
  monto,
  referenciaExterna = "",
  motivo = "",
  concepto = "",
  fechaOperacion = null
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al usuario responsable.");
  }

  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto retirado del PDV debe ser mayor a 0.");
  }

  const refPdv = String(referenciaExterna || "").trim();
  const motivoTexto = String(motivo || "").trim();
  if (!refPdv && !motivoTexto) {
    throw new Error(
      "Ingresa la referencia/folio/sesión del PDV o el motivo del retiro."
    );
  }

  const ahoraISO = new Date().toISOString();
  const fecha = fechaOperacion || ahoraISO.slice(0, 10);
  const conceptoFinal =
    String(concepto || "").trim() ||
    `Retiro de efectivo desde PDV${refPdv ? ` (${refPdv})` : ""}`;

  const movimiento = {
    id: generarUUID(),
    fecha,
    created_at: ahoraISO,
    updated_at: ahoraISO,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    tipo: "RETIRO_PDV",
    monto: Number(montoNum.toFixed(2)),
    concepto: conceptoFinal,
    origen_tipo: "PDV",
    referencia_externa: refPdv,
    motivo: motivoTexto || conceptoFinal,
    traspaso_id: null,
    usuario_origen_id: null,
    usuario_destino_id: usuario.id,
    referencia_id: null,
    tipo_referencia: "PDV",
    synced: false
  };

  await db.flujo_efectivo.add(movimiento);
  return movimiento;
}

export async function registrarRecepcionCajaGeneral({
  usuario,
  monto,
  referenciaExterna = "",
  motivo = "",
  concepto = "",
  fechaOperacion = null
}) {
  if (!usuario || !usuario.id) {
    throw new Error("Debes identificar al usuario responsable.");
  }

  if (usuario.rol !== "admin") {
    throw new Error(
      "Solo el administrador puede recibir fondos desde la caja general del negocio."
    );
  }

  const montoNum = Number(monto) || 0;
  if (montoNum <= 0) {
    throw new Error("El monto recibido de caja general debe ser mayor a 0.");
  }

  const refCaja = String(referenciaExterna || "").trim();
  const motivoTexto = String(motivo || "").trim();
  if (!refCaja && !motivoTexto) {
    throw new Error(
      "Ingresa la referencia/recibo de caja general o el motivo de la recepción."
    );
  }

  const ahoraISO = new Date().toISOString();
  const fecha = fechaOperacion || ahoraISO.slice(0, 10);
  const conceptoFinal =
    String(concepto || "").trim() ||
    `Recepción desde Caja General${refCaja ? ` (${refCaja})` : ""}`;

  const movimiento = {
    id: generarUUID(),
    fecha,
    created_at: ahoraISO,
    updated_at: ahoraISO,
    usuario_id: usuario.id,
    usuario_nombre: usuario.nombre,
    tipo: "RECEPCION_CAJA_GENERAL",
    monto: Number(montoNum.toFixed(2)),
    concepto: conceptoFinal,
    origen_tipo: "CAJA_GENERAL",
    referencia_externa: refCaja,
    motivo: motivoTexto || conceptoFinal,
    traspaso_id: null,
    usuario_origen_id: null,
    usuario_destino_id: usuario.id,
    referencia_id: null,
    tipo_referencia: "CAJA_GENERAL",
    synced: false
  };

  await db.flujo_efectivo.add(movimiento);
  return movimiento;
}

export async function purgarRegistrosSincronizadosAntesDe(
  fechaCorteISO,
  usuarioIdFiltro = null
) {
  const corte = String(fechaCorteISO || "").trim();
  if (!corte) {
    throw new Error("Indica una fecha de corte válida (YYYY-MM-DD).");
  }

  const coincideUsuario = (registro) => {
    if (!usuarioIdFiltro) return true;
    return registro.usuario_id === usuarioIdFiltro;
  };

  let borradosCompras = 0;
  let borradosGastos = 0;
  let borradosFlujo = 0;
  let borradosFotos = 0;

  await db.transaction(
    "rw",
    db.compras,
    db.detalle_compras,
    db.gastos_caja_chica,
    db.detalle_gastos_caja_chica,
    db.flujo_efectivo,
    db.fotos_adjuntas,
    async () => {
      const compras = await db.compras.toArray();
      for (const c of compras) {
        const esPagadaOCancelada =
          c.cancelado ||
          c.estado_pago === "PAGADA" ||
          c.estado_pago === "CANCELADA";
        if (
          c.synced &&
          coincideUsuario(c) &&
          esPagadaOCancelada &&
          c.fecha &&
          c.fecha < corte
        ) {
          await db.detalle_compras.where("compra_id").equals(c.id).delete();
          if (db.fotos_adjuntas) {
            const fotosC = await db.fotos_adjuntas
              .where("referencia_id")
              .equals(c.id)
              .toArray();
            for (const f of fotosC) {
              if (f.synced) {
                await db.fotos_adjuntas.delete(f.id);
                borradosFotos += 1;
              }
            }
          }
          await db.compras.delete(c.id);
          borradosCompras += 1;
        }
      }

      if (db.gastos_caja_chica) {
        const gastos = await db.gastos_caja_chica.toArray();
        for (const g of gastos) {
          const esCerrado =
            g.cancelado ||
            g.estado_pago === "PAGADA" ||
            g.estado_pago === "CANCELADA";
          if (
            g.synced &&
            coincideUsuario(g) &&
            esCerrado &&
            g.fecha &&
            g.fecha < corte
          ) {
            if (db.detalle_gastos_caja_chica) {
              await db.detalle_gastos_caja_chica
                .where("gasto_id")
                .equals(g.id)
                .delete();
            }
            if (db.fotos_adjuntas) {
              const fotosG = await db.fotos_adjuntas
                .where("referencia_id")
                .equals(g.id)
                .toArray();
              for (const f of fotosG) {
                if (f.synced) {
                  await db.fotos_adjuntas.delete(f.id);
                  borradosFotos += 1;
                }
              }
            }
            await db.gastos_caja_chica.delete(g.id);
            borradosGastos += 1;
          }
        }
      }

      if (db.flujo_efectivo) {
        const flujos = await db.flujo_efectivo.toArray();
        for (const f of flujos) {
          if (
            f.synced &&
            coincideUsuario(f) &&
            f.fecha &&
            f.fecha < corte
          ) {
            await db.flujo_efectivo.delete(f.id);
            borradosFlujo += 1;
          }
        }
      }
    }
  );

  return {
    borradosCompras,
    borradosGastos,
    borradosFlujo,
    borradosFotos
  };
}

export async function obtenerIdsUsuariosVisibles(usuario) {
  if (!usuario) return [];
  if (usuario.rol === "admin") return null; // null = acceso total

  if (usuario.rol === "supervisor") {
    const todos = db.usuarios ? await db.usuarios.toArray() : [];
    const subordinados = todos
      .filter((u) => u.supervisor_id === usuario.id)
      .map((u) => u.id);
    return Array.from(new Set([usuario.id, ...subordinados]));
  }

  return [usuario.id];
}

