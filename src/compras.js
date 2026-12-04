import { db } from "./db";

function generarUUID() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function generarSiguienteFolio() {
  const totalCompras = await db.compras.count();
  const numero = String(totalCompras + 1).padStart(4, "0");
  return `CMP-${numero}`;
}

export async function crearCompra({
  proveedorId = null,
  proveedorNombre,
  condicion = "CREDITO",
  metodoPago = "TRANSFERENCIA",
  renglonesEntrada
}) {
  const validos = renglonesEntrada
    .map((r) => {
      const kilos = Number(r.kilos) || 0;
      const precioKilo = Number(r.precio_kilo) || 0;
      return {
        id: generarUUID(),
        producto_id: r.producto_id || r.producto,
        producto_nombre: r.producto,
        kilos,
        precio_kilo: precioKilo,
        subtotal: Number((kilos * precioKilo).toFixed(2))
      };
    })
    .filter((r) => r.kilos > 0);

  if (!proveedorNombre || validos.length === 0) {
    throw new Error("Indica el proveedor y al menos un calibre con kilos mayores a 0.");
  }

  const total = Number(
    validos.reduce((acc, item) => acc + item.subtotal, 0).toFixed(2)
  );

  const esContado = condicion === "CONTADO";
  const estadoPago = esContado ? "PAGADA" : "PENDIENTE";
  const hoyISO = new Date().toISOString().slice(0, 10);
  const fechaPago = esContado ? hoyISO : "";

  const compraId = generarUUID();
  const folio = await generarSiguienteFolio();

  const compra = {
    id: compraId,
    folio,
    fecha: hoyISO,
    proveedor_id: proveedorId || proveedorNombre,
    proveedor_nombre: proveedorNombre.trim(),
    condicion,
    metodo_pago: metodoPago,
    estado_pago: estadoPago,
    fecha_pago: fechaPago,
    total,
    synced: false,
    updated_at: new Date().toISOString()
  };

  const detalles = validos.map((d) => ({
    ...d,
    compra_id: compraId
  }));

  await db.transaction("rw", db.compras, db.detalle_compras, async () => {
    await db.compras.add(compra);
    await db.detalle_compras.bulkAdd(detalles);
  });

  return { compra, detalles };
}

export async function marcarCompraComoPagada(compraId, fechaPagoISO = null) {
  const fechaPago = fechaPagoISO || new Date().toISOString().slice(0, 10);
  await db.compras.update(compraId, {
    estado_pago: "PAGADA",
    fecha_pago: fechaPago,
    synced: false,
    updated_at: new Date().toISOString()
  });
}

export function construirEnlaceWhatsApp(compra, detalles, telefonoDestino = "") {
  const lineas = detalles
    .map(
      (d) =>
        `• ${d.producto_nombre}: ${d.kilos} kg x $${d.precio_kilo.toFixed(2)} = $${d.subtotal.toFixed(2)}`
    )
    .join("\n");

  const texto = [
    `*NOTA DE COMPRA ${compra.folio}*`,
    `Fecha: ${compra.fecha} | ${compra.condicion}`,
    `Proveedor: ${compra.proveedor_nombre}`,
    `----------------------------------`,
    lineas,
    `----------------------------------`,
    `*TOTAL: $${compra.total.toFixed(2)}*`,
    `Método: ${compra.metodo_pago}`,
    `Estado: ${compra.estado_pago}${compra.fecha_pago ? ` (${compra.fecha_pago})` : ""}`
  ].join("\n");

  const numeroLimpio = telefonoDestino.replace(/\D/g, "");
  const baseUrl = numeroLimpio
    ? `https://wa.me/${numeroLimpio}`
    : "https://wa.me/";

  return `${baseUrl}?text=${encodeURIComponent(texto)}`;
}