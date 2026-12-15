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

db.version(6).stores({
  usuarios: "id, nombre, pin, rol, activo",
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores:
    "id, nombre, telefono_wa, dias_credito, saldo_pendiente, activo, fusionado_en_id, synced, updated_at",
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

db.version(7).stores({
  usuarios: "id, nombre, pin, rol, activo",
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores:
    "id, nombre, telefono_wa, dias_credito, saldo_pendiente, activo, fusionado_en_id, synced, updated_at",
  compras:
    "id, folio, fecha, proveedor_id, proveedor_nombre, tipo_movimiento, condicion, metodo_pago, estado_pago, fecha_pago, total, cancelado, requiere_factura, estado_factura, es_retroactivo, synced, updated_at",
  detalle_compras:
    "id, compra_id, producto_id, producto_nombre, kilos, precio_kilo, subtotal",
  gastos_caja_chica:
    "id, folio, fecha, usuario_id, proveedor_nombre, categoria, condicion, metodo_pago, estado_pago, cancelado, requiere_factura, estado_factura, es_retroactivo, synced, updated_at",
  detalle_gastos_caja_chica:
    "id, gasto_id, concepto, cantidad, precio_unitario, subtotal",
  flujo_efectivo:
    "id, fecha, usuario_id, tipo, monto, traspaso_id, usuario_destino_id, estado_traspaso, synced, updated_at",
  fotos_adjuntas:
    "id, referencia_id, tipo_referencia, tipo_documento, fecha, synced"
});

// Ejemplo de actualización en src/db.js (sube de versión si ya estás en 7)
db.version(8).stores({
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores: "id, nombre, telefono_wa, activo, fusionado_en_id, saldo_a_favor, updated_at",
  compras: "id, folio, fecha, proveedor_id, usuario_id, estado_pago, estado_factura, synced, updated_at",
  detalle_compras: "id, compra_id, producto_id, subtotal",
  gastos_caja_chica: "id, folio, fecha, categoria, concepto_id, cuenta_contable, usuario_id, estado_factura, synced, updated_at",
  detalle_gastos_caja_chica: "id, gasto_id, concepto_id, cuenta_contable, subtotal",
  flujo_efectivo: "id, traspaso_id, fecha, usuario_id, tipo, estado_traspaso, synced, updated_at",
  fotos_adjuntas: "id, referencia_id, tipo_referencia, fecha, synced, created_at",
  usuarios: "id, nombre, rol, activo",
  pagos_abonos: "id, referencia_id, tipo_referencia, proveedor_id, fecha_pago, metodo_pago, synced, updated_at",
  movimientos_proveedor: "id, proveedor_id, tipo_movimiento, fecha, referencia_id, synced, updated_at",
  conceptos_gasto: "id, nombre, categoria, cuenta_contable, activo, updated_at"
});

db.version(9).stores({
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores: "id, nombre, telefono_wa, activo, fusionado_en_id, saldo_a_favor, updated_at",
  compras: "id, folio, fecha, proveedor_id, usuario_id, estado_pago, estado_factura, synced, updated_at",
  detalle_compras: "id, compra_id, producto_id, subtotal",
  gastos_caja_chica: "id, folio, fecha, categoria, concepto_id, cuenta_contable, usuario_id, estado_factura, synced, updated_at",
  detalle_gastos_caja_chica: "id, gasto_id, concepto_id, cuenta_contable, subtotal",
  flujo_efectivo: "id, traspaso_id, fecha, usuario_id, tipo, estado_traspaso, synced, updated_at",
  fotos_adjuntas: "id, referencia_id, tipo_referencia, fecha, synced, created_at",
  usuarios: "id, nombre, rol, activo",
  pagos_abonos: "id, referencia_id, tipo_referencia, proveedor_id, fecha_pago, metodo_pago, synced, updated_at",
  movimientos_proveedor: "id, proveedor_id, tipo_movimiento, fecha, referencia_id, synced, updated_at",
  conceptos_gasto: "id, nombre, categoria, cuenta_contable, activo, updated_at",
  fusiones_proveedores: "id, proveedor_origen_id, proveedor_destino_id, created_at",
  comandos_dispositivo: "id, tipo_comando, fecha_corte, activo, created_at"
});

db.version(10).stores({
  productos: "id, nombre, precio_base_hoy, orden",
  proveedores: "id, nombre, telefono_wa, activo, fusionado_en_id, saldo_a_favor, updated_at",
  compras: "id, folio, fecha, proveedor_id, usuario_id, estado_pago, estado_factura, synced, updated_at",
  detalle_compras: "id, compra_id, producto_id, subtotal",
  gastos_caja_chica: "id, folio, fecha, categoria, concepto_id, cuenta_contable, usuario_id, estado_factura, synced, updated_at",
  detalle_gastos_caja_chica: "id, gasto_id, concepto_id, cuenta_contable, subtotal",
  flujo_efectivo: "id, traspaso_id, fecha, usuario_id, tipo, estado_traspaso, synced, updated_at",
  fotos_adjuntas: "id, referencia_id, tipo_referencia, fecha, synced, created_at",
  usuarios: "id, nombre, rol, supervisor_id, activo",
  pagos_abonos: "id, referencia_id, tipo_referencia, proveedor_id, fecha_pago, metodo_pago, synced, updated_at",
  movimientos_proveedor: "id, proveedor_id, tipo_movimiento, fecha, referencia_id, synced, updated_at",
  conceptos_gasto: "id, nombre, categoria, cuenta_contable, activo, updated_at",
  fusiones_proveedores: "id, proveedor_origen_id, proveedor_destino_id, created_at",
  comandos_dispositivo: "id, tipo_comando, fecha_corte, activo, created_at",
  dispositivos: "dispositivo_id, ultimo_usuario_id, updated_at"
});

const PRODUCTOS_INICIALES = [
  { id: "prod-1", nombre: "Aguacate Grande", precio_base_hoy: 0, orden: 1 },
  { id: "prod-2", nombre: "Aguacate Mediano", precio_base_hoy: 0, orden: 2 },
  { id: "prod-3", nombre: "Aguacate Chico", precio_base_hoy: 0, orden: 3 },
  { id: "prod-4", nombre: "Aguacate Desecho", precio_base_hoy: 0, orden: 4 },
  { id: "prod-5", nombre: "Aguacate Negro", precio_base_hoy: 0, orden: 5 },
  { id: "prod-6", nombre: "Aguacate Canica", precio_base_hoy: 0, orden: 6 },
  { id: "prod-7", nombre: "Aguacate Mix", precio_base_hoy: 0, orden: 7 },
		{ id: "prod-8", nombre: "Concepto / Producto Adicional", precio_base_hoy: 0, orden: 8 }
];

const USUARIOS_INICIALES = [];


export async function inicializarDatosLocales() {
  const countProd = await db.productos.count();
  if (countProd === 0) {
    await db.productos.bulkPut(PRODUCTOS_INICIALES);
  }

  if (db.usuarios && Array.isArray(USUARIOS_INICIALES) && USUARIOS_INICIALES.length > 0) {
    const countUsr = await db.usuarios.count();
    if (countUsr === 0) {
      await db.usuarios.bulkPut(USUARIOS_INICIALES);
    }
  }

  const countProv = await db.proveedores.count();
  if (countProv === 0) {
    await db.proveedores.put({
      id: "PROV-GENERICO",
      nombre: "Público en General",
      telefono_wa: "",
      dias_credito: 0,
      saldo_pendiente: 0,
      activo: true,
      fusionado_en_id: null,
      synced: false,
      updated_at: new Date().toISOString()
    });
  }
}

export async function actualizarPrecioProducto(productoId, nuevoPrecio) {
  await db.productos.update(productoId, {
    precio_base_hoy: Number(nuevoPrecio) || 0
  });
}

export async function inicializarCatalogo() {
  await inicializarDatosLocales();
}