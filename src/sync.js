import { db } from "./db";
import { supabase } from "./supabaseClient";

const SUPABASE_HABILITADO = true;
const BUCKET_FOTOS = "comprobantes";

function limpiarPayload(obj, camposExcluir = ["synced"]) {
  const limpio = {};
  for (const [k, v] of Object.entries(obj)) {
    if (camposExcluir.includes(k)) continue;
    limpio[k] = v === undefined ? null : v;
  }
  return limpio;
}

async function subirFotosPendientes() {
  if (!db.fotos_adjuntas) return;

  const todasFotos = await db.fotos_adjuntas.toArray();
  const pendientes = todasFotos.filter((f) => !f.synced);

  for (const foto of pendientes) {
    let urlFinal = foto.foto_url || "";

    if (foto.blob && (!urlFinal || urlFinal.startsWith("data:") || urlFinal.startsWith("blob:"))) {
      const ext = (foto.blob.type || "image/jpeg").includes("png") ? "png" : "jpg";
      const rutaArchivo = `${(foto.tipo_referencia || "adjuntos").toLowerCase()}/${foto.referencia_id}/${foto.id}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from(BUCKET_FOTOS)
        .upload(rutaArchivo, foto.blob, {
          contentType: foto.blob.type || "image/jpeg",
          upsert: true
        });

      if (!uploadError) {
        const { data: pubData } = supabase.storage
          .from(BUCKET_FOTOS)
          .getPublicUrl(rutaArchivo);
        if (pubData?.publicUrl) {
          urlFinal = pubData.publicUrl;
        }
      }
    }

    const filaFoto = limpiarPayload({
      id: foto.id,
      referencia_id: foto.referencia_id,
      tipo_referencia: foto.tipo_referencia,
      tipo_documento: foto.tipo_documento || "RECIBO",
      etiqueta: foto.etiqueta || "",
      fecha: foto.fecha || null,
      foto_url: urlFinal
    });

    const { error: dbFotoError } = await supabase
      .from("fotos_adjuntas")
      .upsert(filaFoto, { onConflict: "id" });

    if (dbFotoError) {
      throw new Error(`Error al subir fotos_adjuntas: ${dbFotoError.message}`);
    }

    await db.fotos_adjuntas.update(foto.id, {
      foto_url: urlFinal,
      synced: true
    });
  }
}

export async function sincronizarConSupabase() {
  if (!SUPABASE_HABILITADO) {
    return {
      ok: true,
      mode: "local",
      syncedCount: 0,
      msg: "Modo local activo: guardado en Dexie. Usa 'CSV Odoo' para descargar tu archivo."
    };
  }

  if (!navigator.onLine) {
    return { ok: false, reason: "offline", msg: "Sin conexión a internet." };
  }

  const todasCompras = await db.compras.toArray();
  const comprasPendientes = todasCompras.filter((c) => !c.synced);

  const todosDetalles = await db.detalle_compras.toArray();
  const comprasIds = comprasPendientes.map((c) => c.id).filter(Boolean);
  const detallesPendientes = todosDetalles.filter((d) => comprasIds.includes(d.compra_id));

  const todosGastos = await db.gastos_caja_chica.toArray();
  const gastosPendientes = todosGastos.filter((g) => !g.synced);

  const todosFlujos = await db.flujo_efectivo.toArray();
  const flujosPendientes = todosFlujos.filter((f) => !f.synced);

  if (comprasPendientes.length > 0) {
    const payloadCompras = comprasPendientes.map((c) => limpiarPayload(c));
    const { error } = await supabase
      .from("compras")
      .upsert(payloadCompras, { onConflict: "id" });
    if (error) throw new Error(`Error al subir compras: ${error.message}`);
  }

  if (detallesPendientes.length > 0) {
    const payloadDetalles = detallesPendientes.map((d) => limpiarPayload(d));
    const { error } = await supabase
      .from("detalle_compras")
      .upsert(payloadDetalles, { onConflict: "id" });
    if (error) throw new Error(`Error al subir detalles: ${error.message}`);
  }

  if (gastosPendientes.length > 0) {
    const payloadGastos = gastosPendientes.map((g) => limpiarPayload(g));
    const { error } = await supabase
      .from("gastos_caja_chica")
      .upsert(payloadGastos, { onConflict: "id" });
    if (error) throw new Error(`Error al subir gastos_caja_chica: ${error.message}`);
  }

  if (flujosPendientes.length > 0) {
    const payloadFlujos = flujosPendientes.map((f) => limpiarPayload(f));
    const { error } = await supabase
      .from("flujo_efectivo")
      .upsert(payloadFlujos, { onConflict: "id" });
    if (error) throw new Error(`Error al subir flujo_efectivo: ${error.message}`);
  }

  await subirFotosPendientes();

  const ahora = new Date().toISOString();
  for (const id of comprasIds) {
    await db.compras.update(id, { synced: true, updated_at: ahora });
  }
  for (const g of gastosPendientes) {
    await db.gastos_caja_chica.update(g.id, { synced: true, updated_at: ahora });
  }
  for (const f of flujosPendientes) {
    await db.flujo_efectivo.update(f.id, { synced: true, updated_at: ahora });
  }

  const totalSubidos =
    comprasPendientes.length + gastosPendientes.length + flujosPendientes.length;

  return {
    ok: true,
    syncedCount: totalSubidos,
    msg: `Sincronización completa (${totalSubidos} movimientos actualizados).`
  };
}

export async function exportarComprasCSVParaOdoo() {
  const compras = await db.compras.toArray();
  const detalles = await db.detalle_compras.toArray();

  const encabezados = [
    "folio_compra",
    "fecha",
    "es_retroactivo",
    "motivo_retroactivo",
    "proveedor",
    "producto",
    "kilos",
    "precio_kilo",
    "subtotal",
    "condicion",
    "metodo_pago",
    "estado_pago",
    "fecha_pago",
    "requiere_factura",
    "estado_factura",
    "folio_factura",
    "cancelado",
    "razon_cancelacion"
  ];

  const filas = [encabezados.join(",")];

  for (const compra of compras) {
    const renglones = detalles.filter((d) => d.compra_id === compra.id);
    for (const r of renglones) {
      const valores = [
        compra.folio,
        compra.fecha,
        compra.es_retroactivo ? "SI" : "NO",
        compra.motivo_retroactivo || "",
        compra.proveedor_nombre,
        r.producto_nombre,
        r.kilos,
        r.precio_kilo,
        r.subtotal,
        compra.condicion,
        compra.metodo_pago,
        compra.estado_pago,
        compra.fecha_pago || "",
        compra.requiere_factura ? "SI" : "NO",
        compra.estado_factura || "NO_APLICA",
        compra.folio_factura || "",
        compra.cancelado ? "SI" : "NO",
        compra.razon_cancelacion || ""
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