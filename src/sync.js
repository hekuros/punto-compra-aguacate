import { db } from "./db";
import { supabase } from "./supabaseClient";

async function subirFotoSiExiste(referenciaId) {
  const foto = await db.fotos_adjuntas
    .where("referencia_id")
    .equals(referenciaId)
    .first();

  if (!foto) return null;
  if (foto.foto_url) return foto.foto_url;
  if (!foto.blob) return null;

  const rutaArchivo = `${foto.tipo_referencia.toLowerCase()}/${referenciaId}-${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from("comprobantes")
    .upload(rutaArchivo, foto.blob, {
      contentType: "image/jpeg",
      upsert: false
    });

  if (error) {
    throw new Error(`Error al subir foto de ${referenciaId}: ${error.message}`);
  }

  const { data } = supabase.storage
    .from("comprobantes")
    .getPublicUrl(rutaArchivo);

  const urlPublica = data?.publicUrl || "";
  await db.fotos_adjuntas.update(foto.id, {
    foto_url: urlPublica,
    synced: true
  });

  return urlPublica;
}

export async function sincronizarConSupabase() {
  if (!navigator.onLine) {
    return { ok: false, reason: "offline", msg: "Sin conexión a internet (guardado en el teléfono)." };
  }

  let totalSincronizados = 0;

  // 1. Compras y devoluciones pendientes
  const todasCompras = await db.compras.toArray();
  const comprasPendientes = todasCompras.filter((c) => !c.synced);

  if (comprasPendientes.length > 0) {
    const todosDetalles = await db.detalle_compras.toArray();
    const comprasPayload = [];
    const detallesPayload = [];

    for (const c of comprasPendientes) {
      let fotoUrl = c.foto_url || "";
      if (!fotoUrl) {
        fotoUrl = (await subirFotoSiExiste(c.id)) || "";
      }

      comprasPayload.push({
        id: c.id,
        folio: c.folio,
        fecha: c.fecha,
        usuario_id: c.usuario_id,
        usuario_nombre: c.usuario_nombre,
        proveedor_id: c.proveedor_id,
        proveedor_nombre: c.proveedor_nombre,
        tipo_movimiento: c.tipo_movimiento,
        condicion: c.condicion,
        metodo_pago: c.metodo_pago,
        estado_pago: c.estado_pago,
        fecha_pago: c.fecha_pago || null,
        total: c.total,
        foto_url: fotoUrl || null,
        updated_at: c.updated_at || new Date().toISOString()
      });

      const renglones = todosDetalles.filter((d) => d.compra_id === c.id);
      for (const r of renglones) {
        detallesPayload.push({
          id: r.id,
          compra_id: r.compra_id,
          producto_id: r.producto_id,
          producto_nombre: r.producto_nombre,
          kilos: r.kilos,
          precio_kilo: r.precio_kilo,
          subtotal: r.subtotal
        });
      }
    }

    const { error: errCompras } = await supabase
      .from("compras")
      .upsert(comprasPayload, { onConflict: "id" });

    if (errCompras) {
      throw new Error(`Error al subir compras: ${errCompras.message}`);
    }

    if (detallesPayload.length > 0) {
      const { error: errDetalles } = await supabase
        .from("detalle_compras")
        .upsert(detallesPayload, { onConflict: "id" });

      if (errDetalles) {
        throw new Error(`Error al subir detalles: ${errDetalles.message}`);
      }
    }

    for (const c of comprasPendientes) {
      await db.compras.update(c.id, { synced: true });
    }
    totalSincronizados += comprasPendientes.length;
  }

  // 2. Gastos de caja chica pendientes
  const todosGastos = await db.gastos_caja_chica.toArray();
  const gastosPendientes = todosGastos.filter((g) => !g.synced);

  if (gastosPendientes.length > 0) {
    const gastosPayload = [];
    for (const g of gastosPendientes) {
      let fotoUrl = g.foto_url || "";
      if (!fotoUrl) {
        fotoUrl = (await subirFotoSiExiste(g.id)) || "";
      }

      gastosPayload.push({
        id: g.id,
        folio: g.folio,
        fecha: g.fecha,
        usuario_id: g.usuario_id,
        usuario_nombre: g.usuario_nombre,
        proveedor_nombre: g.proveedor_nombre || "",
        categoria: g.categoria,
        concepto: g.concepto,
        monto: g.monto,
        condicion: g.condicion || "CONTADO",
        metodo_pago: g.metodo_pago,
        estado_pago: g.estado_pago || "PAGADA",
        fecha_pago: g.fecha_pago || null,
        foto_url: fotoUrl || null,
        updated_at: g.updated_at || new Date().toISOString()
      });
    }

    const { error: errGastos } = await supabase
      .from("gastos_caja_chica")
      .upsert(gastosPayload, { onConflict: "id" });

    if (errGastos) {
      throw new Error(`Error al subir gastos de caja chica: ${errGastos.message}`);
    }

    for (const g of gastosPendientes) {
      await db.gastos_caja_chica.update(g.id, { synced: true });
    }
    totalSincronizados += gastosPendientes.length;
  }

  // 3. Flujo de efectivo pendiente
  const todosFlujos = await db.flujo_efectivo.toArray();
  const flujosPendientes = todosFlujos.filter((f) => !f.synced);

  if (flujosPendientes.length > 0) {
    const flujosPayload = flujosPendientes.map((f) => ({
      id: f.id,
      fecha: f.fecha,
      usuario_id: f.usuario_id,
      usuario_nombre: f.usuario_nombre,
      tipo: f.tipo,
      concepto: f.concepto,
      monto: f.monto
    }));

    const { error: errFlujos } = await supabase
      .from("flujo_efectivo")
      .upsert(flujosPayload, { onConflict: "id" });

    if (errFlujos) {
      throw new Error(`Error al subir flujo de efectivo: ${errFlujos.message}`);
    }

    for (const f of flujosPendientes) {
      await db.flujo_efectivo.update(f.id, { synced: true });
    }
    totalSincronizados += flujosPendientes.length;
  }

  return {
    ok: true,
    syncedCount: totalSincronizados,
    msg:
      totalSincronizados > 0
        ? `Sincronizados ${totalSincronizados} registros con Supabase.`
        : "Todo está sincronizado con Supabase."
  };
}

export async function exportarComprasCSVParaOdoo() {
  const compras = await db.compras.toArray();
  const detalles = await db.detalle_compras.toArray();

  const encabezados = [
    "folio_compra",
    "fecha",
    "responsable",
    "proveedor",
    "tipo_movimiento",
    "producto",
    "kilos",
    "precio_kilo",
    "subtotal",
    "condicion",
    "metodo_pago",
    "estado_pago",
    "fecha_pago",
    "cancelado",
    "razon_cancelacion",
    "foto_url"
  ];

  const filas = [encabezados.join(",")];

  for (const compra of compras) {
    const renglones = detalles.filter((d) => d.compra_id === compra.id);
    for (const r of renglones) {
      const valores = [
        compra.folio,
        compra.fecha,
        compra.usuario_nombre || "",
        compra.proveedor_nombre,
        compra.tipo_movimiento || "COMPRA",
        r.producto_nombre,
        r.kilos,
        r.precio_kilo,
        r.subtotal,
        compra.condicion,
        compra.metodo_pago,
        compra.estado_pago,
        compra.fecha_pago || "",
        compra.cancelado ? "SI" : "NO",
        compra.razon_cancelacion || "",
        compra.foto_url || ""
      ].map((val) => {
        const str = String(val ?? "").replace(/"/g, '""');
        return `"${str}"`;
      });
      filas.push(valores.join(","));
    }
  }

  const csvContent = "\uFEFF" + filas.join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  const hoy = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", `compras_aguacate_odoo_${hoy}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}