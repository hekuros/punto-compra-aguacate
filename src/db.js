import Dexie from "dexie";

export const db = new Dexie("PuntoCompraCajaChicaDB");

db.version(5).stores({
  usuarios: "id, nombre, pin, rol, activo",
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores: "id, nombre, telefono_wa, dias_credito, saldo_pendiente, activo",
  compras:
    "id, folio, fecha, proveedor_id, proveedor_nombre, tipo_movimiento, condicion, metodo_pago, estado_pago, fecha_pago, total, cancelado, requiere_factura, estado_factura, es_retroactivo, synced, updated_at",
  detalle_compras:
    "id, compra_id, producto_id, producto_nombre, kilos, precio_kilo, subtotal",
  gastos_caja_chica:
    "id, folio, fecha, usuario_id, proveedor_nombre, categoria, condicion, metodo_pago, estado_pago, cancelado, requiere_factura, estado_factura, es_retroactivo, synced, updated_at",
  flujo_efectivo:
    "id, fecha, usuario_id, tipo, monto, synced, updated_at",
  fotos_adjuntas:
    "id, referencia_id, tipo_referencia, tipo_documento, fecha, synced"
});

const PRODUCTOS_INICIALES = [
  { id: "prod-1", nombre: "Aguacate Grande", precio_base_hoy: 0, orden: 1 },
  { id: "prod-2", nombre: "Aguacate Mediano", precio_base_hoy: 0, orden: 2 },
  { id: "prod-3", nombre: "Aguacate Chico", precio_base_hoy: 0, orden: 3 },
  { id: "prod-4", nombre: "Aguacate Desecho", precio_base_hoy: 0, orden: 4 },
  { id: "prod-5", nombre: "Aguacate Negro", precio_base_hoy: 0, orden: 5 },
  { id: "prod-6", nombre: "Aguacate Canica", precio_base_hoy: 0, orden: 6 },
  { id: "prod-7", nombre: "Aguacate Mix", precio_base_hoy: 0, orden: 7 }
];

const USUARIOS_INICIALES = [
  { id: "usr-1", nombre: "Comprador 1", pin: "1234", rol: "comprador", activo: true },
  { id: "usr-2", nombre: "Comprador 2", pin: "5678", rol: "comprador", activo: true }
];

export async function inicializarDatosLocales() {
  const countProd = await db.productos.count();
  if (countProd === 0) {
    await db.productos.bulkAdd(PRODUCTOS_INICIALES);
  }

  const countUsr = await db.usuarios.count();
  if (countUsr === 0) {
    await db.usuarios.bulkAdd(USUARIOS_INICIALES);
  }

  const countProv = await db.proveedores.count();
  if (countProv === 0) {
    await db.proveedores.add({
      id: "PROV-GENERICO",
      nombre: "Público en General",
      telefono_wa: "",
      dias_credito: 0,
      saldo_pendiente: 0,
      activo: true
    });
  }
}

export async function actualizarPrecioProducto(productoId, nuevoPrecio) {
  await db.productos.update(productoId, {
    precio_base_hoy: Number(nuevoPrecio) || 0
  });
}

export async function inicializarCatalogo() {
  const count = await db.productos.count();
  if (count === 0) {
    await db.productos.bulkAdd(PRODUCTOS_INICIALES);
  }
}

