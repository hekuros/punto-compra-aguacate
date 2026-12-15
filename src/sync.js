import { db } from "./db";
import { supabase } from "./supabaseClient";
import {
  purgarRegistrosSincronizadosAntesDe,
  obtenerIdsUsuariosVisibles
} from "./operaciones";

const STORAGE_DEVICE_KEY = "acopio_dispositivo_id";

export function obtenerIdDispositivo() {
  let id = localStorage.getItem(STORAGE_DEVICE_KEY);
  if (!id) {
    id = `dev-${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;
    localStorage.setItem(STORAGE_DEVICE_KEY, id);
  }
  return id;
}

export function leerDatosTelefono() {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { resumen: "Entorno no navegador", detalle: {} };
  }

  const ua = navigator.userAgent || "";
  const esMovil = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const plataforma =
    navigator.userAgentData?.platform || navigator.platform || "Desconocida";
  const idioma = navigator.language || "";
  const zonaHoraria =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  const pantalla = `${window.screen?.width || 0}x${window.screen?.height || 0}`;
  const memoriaGb = navigator.deviceMemory || null;
  const nucleos = navigator.hardwareConcurrency || null;
  const esPwa =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    Boolean(window.navigator.standalone);

  const detalle = {
    es_movil: esMovil,
    es_pwa: esPwa,
    plataforma,
    pantalla,
    idioma,
    zona_horaria: zonaHoraria,
    memoria_gb: memoriaGb,
    nucleos_cpu: nucleos,
    user_agent: ua
  };

  const partes = [
    esMovil ? "Móvil" : "Escritorio",
    esPwa ? "PWA" : "Navegador",
    plataforma,
    pantalla !== "0x0" ? pantalla : null,
    memoriaGb ? `${memoriaGb}GB RAM` : null
  ].filter(Boolean);

  return {
    resumen: partes.join(" · "),
    detalle
  };
}

export async function registrarDispositivoAlLogin(usuario) {
  if (!navigator.onLine || !usuario?.id) {
    return { ok: true, bloqueado: false, offline: true };
  }

  const dispositivoId = obtenerIdDispositivo();
  const ahoraISO = new Date().toISOString();
  const { resumen, detalle } = leerDatosTelefono();

  const { data: existente, error: errConsulta } = await supabase
    .from("dispositivos_registrados")
    .select("dispositivo_id, autorizado, motivo_bloqueo, tipo_dispositivo")
    .eq("dispositivo_id", dispositivoId)
    .maybeSingle();

  if (errConsulta) {
    throw new Error(`Error al verificar dispositivo: ${errConsulta.message}`);
  }

  if (existente && existente.autorizado === false) {
    return {
      ok: false,
      bloqueado: true,
      motivo:
        existente.motivo_bloqueo ||
        "Este dispositivo fue rechazado o revocado por administración."
    };
  }

  const tipoGuardado =
    localStorage.getItem("acopio_tipo_dispositivo") ||
    existente?.tipo_dispositivo ||
    (detalle.es_movil ? "PERSONAL" : "CORPORATIVO");

  const payload = {
    dispositivo_id: dispositivoId,
    autorizado: true,
    motivo_bloqueo: "",
    tipo_dispositivo: tipoGuardado,
    ultimo_usuario_id: usuario.id,
    ultimo_usuario_nombre: usuario.nombre || "",
    info_dispositivo: resumen,
    datos_telefono: detalle,
    updated_at: ahoraISO
  };

  const { error: errUpsert } = await supabase
    .from("dispositivos_registrados")
    .upsert([payload], { onConflict: "dispositivo_id" });

  if (errUpsert) {
    throw new Error(
      `Error al enviar datos del dispositivo a Admin D0: ${errUpsert.message}`
    );
  }

  return { ok: true, bloqueado: false, dispositivoId, resumen };
}

async function descargarUsuarios() {
  if (!db.usuarios) return;
  const { data, error } = await supabase
    .from("usuarios")
    .select("id, nombre, pin, rol, supervisor_id, activo, updated_at");

  if (error) {
    throw new Error(`Error al descargar usuarios: ${error.message}`);
  }
  if (!Array.isArray(data)) return;

  const idsRemotos = new Set(data.map((u) => u.id));
  const localesActuales = await db.usuarios.toArray();

  for (const local of localesActuales) {
    if (!idsRemotos.has(local.id)) {
      await db.usuarios.delete(local.id);
    }
  }

  for (const u of data) {
    await db.usuarios.put({
      id: u.id,
      nombre: u.nombre,
      pin: u.pin,
      rol: u.rol || "comprador",
      supervisor_id: u.supervisor_id || null,
      activo: u.activo !== false
    });
  }
}

async function verificarDispositivoAutorizado(dispositivoId) {
  const { data, error } = await supabase
    .from("dispositivos_registrados")
    .select("dispositivo_id, autorizado, motivo_bloqueo")
    .eq("dispositivo_id", dispositivoId)
    .maybeSingle();

  if (error) {
    throw new Error(`Error al validar dispositivo: ${error.message}`);
  }
  if (data && data.autorizado === false) {
    throw new Error(
      `Dispositivo bloqueado remotamente: ${data.motivo_bloqueo || "Contacta al administrador."}`
    );
  }
}

async function registrarDispositivoYSesion(dispositivoId = obtenerIdDispositivo()) {
  if (!dispositivoId) return;

  const usuarioActivoId = localStorage.getItem("acopio_usuario_activo_id") || "";
  let usuarioNombre = "";

  if (usuarioActivoId && db.usuarios) {
    const usr = await db.usuarios.get(usuarioActivoId);
    usuarioNombre = usr?.nombre || "";
  }

  const { resumen, detalle } = leerDatosTelefono();
  const tipoGuardado =
    localStorage.getItem("acopio_tipo_dispositivo") ||
    (detalle.es_movil ? "PERSONAL" : "CORPORATIVO");

  const payload = {
    dispositivo_id: dispositivoId,
    tipo_dispositivo: tipoGuardado,
    ultimo_usuario_id: usuarioActivoId || null,
    ultimo_usuario_nombre: usuarioNombre,
    info_dispositivo: resumen,
    datos_telefono: detalle,
    updated_at: new Date().toISOString()
    // NO incluir "autorizado" aquí
  };

  const { error } = await supabase
    .from("dispositivos_registrados")
    .upsert([payload], { onConflict: "dispositivo_id" });

  if (error) {
    throw new Error(`Error al registrar sesión de dispositivo: ${error.message}`);
  }
}

async function descargarCatalogoProveedores() {
  if (!db.proveedores) return;

  const { data, error } = await supabase
    .from("proveedores")
    .select(
      "id, nombre, alias, telefono_wa, dias_credito, saldo_pendiente, saldo_a_favor, saldo_por_reembolsar, activo, fusionado_en_id, updated_at"
    );

  if (error) {
    throw new Error(`Error al descargar proveedores: ${error.message}`);
  }

  if (!Array.isArray(data) || data.length === 0) return;

  for (const remoto of data) {
    const local = await db.proveedores.get(remoto.id);
    if (local && local.synced === false) continue;

    await db.proveedores.put({
      id: remoto.id,
      nombre: remoto.nombre,
      alias: remoto.alias || "",
      telefono_wa: remoto.telefono_wa || "",
      dias_credito: Number(remoto.dias_credito) || 0,
      saldo_pendiente: Number(remoto.saldo_pendiente) || 0,
      saldo_a_favor: Number(remoto.saldo_a_favor) || 0,
      saldo_por_reembolsar: Number(remoto.saldo_por_reembolsar) || 0,
      activo: remoto.activo !== false,
      fusionado_en_id: remoto.fusionado_en_id || null,
      synced: true,
      updated_at: remoto.updated_at || new Date().toISOString()
    });
  }
}

async function subirFusionesPendientes() {
  if (!db.fusiones_proveedores) return 0;

  const fusiones = await db.fusiones_proveedores.toArray();
  const pendientes = fusiones.filter((f) => !f.synced);
  if (pendientes.length === 0) return 0;

  const payload = pendientes.map((f) => ({
    id: f.id,
    proveedor_origen_id: f.proveedor_origen_id,
    proveedor_origen_nombre: f.proveedor_origen_nombre || "",
    proveedor_destino_id: f.proveedor_destino_id,
    proveedor_destino_nombre: f.proveedor_destino_nombre || "",
    ejecutado_por: f.ejecutado_por || "Admin",
    created_at: f.created_at || new Date().toISOString()
  }));

  const { error } = await supabase
    .from("fusiones_proveedores")
    .upsert(payload, { onConflict: "id" });

  if (error) {
    throw new Error(`Error al subir fusiones_proveedores: ${error.message}`);
  }

  for (const f of pendientes) {
    await db.fusiones_proveedores.update(f.id, { synced: true });
  }

  return pendientes.length;
}

export async function descargarMovimientosBase(usuarioParam = null) {
  const usuarioIdActivo = localStorage.getItem("acopio_usuario_activo_id");
  const usuario =
    usuarioParam ||
    (usuarioIdActivo && db.usuarios ? await db.usuarios.get(usuarioIdActivo) : null);

  if (!usuario) return { compras: 0, gastos: 0, flujo: 0 };

  const idsVisibles = await obtenerIdsUsuariosVisibles(usuario);
  let descargadasCompras = 0;
  let descargadasGastos = 0;
  let descargadasFlujo = 0;

  // 1. Compras
  if (db.compras) {
    let query = supabase.from("compras").select("*");
    if (Array.isArray(idsVisibles)) {
      query = query.in("usuario_id", idsVisibles);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Error al descargar compras: ${error.message}`);

    for (const remoto of data || []) {
      const local = await db.compras.get(remoto.id);
      if (local && local.synced === false) continue;
      await db.compras.put({ ...remoto, synced: true });
      descargadasCompras += 1;
    }
  }

  // 2. Gastos de caja chica
  if (db.gastos_caja_chica) {
    let query = supabase.from("gastos_caja_chica").select("*");
    if (Array.isArray(idsVisibles)) {
      query = query.in("usuario_id", idsVisibles);
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Error al descargar gastos_caja_chica: ${error.message}`);
    }

    for (const remoto of data || []) {
      const local = await db.gastos_caja_chica.get(remoto.id);
      if (local && local.synced === false) continue;
      await db.gastos_caja_chica.put({ ...remoto, synced: true });
      descargadasGastos += 1;
    }
  }

  // 3. Flujo de efectivo
  if (db.flujo_efectivo) {
    let query = supabase.from("flujo_efectivo").select("*");
    if (Array.isArray(idsVisibles)) {
      query = query.in("usuario_id", idsVisibles);
    }
    const { data, error } = await query;
    if (error) {
      throw new Error(`Error al descargar flujo_efectivo: ${error.message}`);
    }

    for (const remoto of data || []) {
      const local = await db.flujo_efectivo.get(remoto.id);
      if (local && local.synced === false) continue;
      await db.flujo_efectivo.put({ ...remoto, synced: true });
      descargadasFlujo += 1;
    }
  }

  return {
    compras: descargadasCompras,
    gastos: descargadasGastos,
    flujo: descargadasFlujo
  };
}

function fechaONull(valor) {
  if (!valor) return null;
  const limpia = String(valor).trim();
  return limpia === "" ? null : limpia;
}

function normalizarCompraParaSupabase(compra) {
  const esRetroactivo = Boolean(compra.es_retroactivo);
  const requiereFactura = Boolean(compra.requiere_factura);
  const totalNum = Number(compra.total) || 0;
  const pagadoNum =
    compra.monto_pagado !== undefined
      ? Number(compra.monto_pagado) || 0
      : compra.estado_pago === "PAGADA"
      ? Math.abs(totalNum)
      : 0;
  const saldoNum =
    compra.saldo_pendiente !== undefined
      ? Number(compra.saldo_pendiente) || 0
      : compra.cancelado || compra.estado_pago === "CANCELADA"
      ? 0
      : compra.estado_pago === "PAGADA"
      ? 0
      : Math.max(0, Math.abs(totalNum) - pagadoNum);

  return {
    id: compra.id,
    folio: compra.folio,
    fecha: fechaONull(compra.fecha),
    fecha_captura:
      compra.fecha_captura || compra.updated_at || new Date().toISOString(),
    es_retroactivo: esRetroactivo,
    motivo_retroactivo: esRetroactivo
      ? String(compra.motivo_retroactivo || "").trim()
      : "",
    estado_revision_admin:
      compra.estado_revision_admin ||
      (esRetroactivo ? "PENDIENTE_REVISION_ADMIN" : "APROBADO"),
    requiere_factura: requiereFactura,
    estado_factura:
      compra.estado_factura ||
      (requiereFactura ? "PENDIENTE_FACTURA" : "NO_REQUIERE"),
    folio_factura: compra.folio_factura || "",
    usuario_id: compra.usuario_id || null,
    usuario_nombre: compra.usuario_nombre || "",
    proveedor_id: compra.proveedor_id,
    proveedor_nombre: compra.proveedor_nombre,
    tipo_movimiento: compra.tipo_movimiento || "COMPRA",
    condicion: compra.condicion,
    metodo_pago: compra.metodo_pago || "EFECTIVO",
    estado_pago: compra.estado_pago,
    fecha_pago: fechaONull(compra.fecha_pago),
    total: totalNum,
    monto_pagado: pagadoNum,
    saldo_pendiente: saldoNum,
    cancelado: Boolean(compra.cancelado),
    razon_cancelacion: compra.razon_cancelacion || "",
    fecha_cancelacion: fechaONull(compra.fecha_cancelacion),
    cancelado_por: compra.cancelado_por || "",
    foto_url: compra.foto_url || "",
    updated_at: compra.updated_at || new Date().toISOString()
  };
}

function normalizarGastoParaSupabase(gasto) {
  const esRetroactivo = Boolean(gasto.es_retroactivo);
  const requiereFactura = Boolean(gasto.requiere_factura);
  const montoNum = Number(gasto.monto) || 0;
  const pagadoNum =
    gasto.monto_pagado !== undefined
      ? Number(gasto.monto_pagado) || 0
      : gasto.estado_pago === "PAGADA"
      ? Math.abs(montoNum)
      : 0;
  const saldoNum =
    gasto.saldo_pendiente !== undefined
      ? Number(gasto.saldo_pendiente) || 0
      : gasto.cancelado || gasto.estado_pago === "CANCELADA"
      ? 0
      : gasto.estado_pago === "PAGADA"
      ? 0
      : Math.max(0, Math.abs(montoNum) - pagadoNum);

  return {
    id: gasto.id,
    folio: gasto.folio,
    fecha: fechaONull(gasto.fecha),
    fecha_captura:
      gasto.fecha_captura || gasto.updated_at || new Date().toISOString(),
    es_retroactivo: esRetroactivo,
    motivo_retroactivo: esRetroactivo
      ? String(gasto.motivo_retroactivo || "").trim()
      : "",
    estado_revision_admin:
      gasto.estado_revision_admin ||
      (esRetroactivo ? "PENDIENTE_REVISION_ADMIN" : "APROBADO"),
    requiere_factura: requiereFactura,
    estado_factura:
      gasto.estado_factura ||
      (requiereFactura ? "PENDIENTE_FACTURA" : "NO_REQUIERE"),
    folio_factura: gasto.folio_factura || "",
    usuario_id: gasto.usuario_id || null,
    usuario_nombre: gasto.usuario_nombre || "",
    proveedor_nombre: gasto.proveedor_nombre || "Sin proveedor especificado",
    categoria: gasto.categoria,
    concepto_id: gasto.concepto_id || null,
    cuenta_contable: gasto.cuenta_contable || "",
    concepto: gasto.concepto || gasto.descripcion || "",
    monto: montoNum,
    monto_pagado: pagadoNum,
    saldo_pendiente: saldoNum,
    condicion: gasto.condicion || "CONTADO",
    metodo_pago: gasto.metodo_pago || "EFECTIVO",
    estado_pago: gasto.estado_pago || "PAGADA",
    fecha_pago: fechaONull(gasto.fecha_pago),
    cancelado: Boolean(gasto.cancelado),
    razon_cancelacion: gasto.razon_cancelacion || "",
    fecha_cancelacion: fechaONull(gasto.fecha_cancelacion),
    cancelado_por: gasto.cancelado_por || "",
    foto_url: gasto.foto_url || "",
    updated_at: gasto.updated_at || new Date().toISOString()
  };
}

async function ejecutarComandosRemotos() {
  if (!db.comandos_dispositivo) return;

  const { data, error } = await supabase
    .from("comandos_dispositivo")
    .select("id, tipo_comando, fecha_corte, activo, usuario_id, dispositivo_id, created_at")
    .eq("activo", true);

  if (error) {
    throw new Error(`Error al consultar comandos_dispositivo: ${error.message}`);
  }

  if (!Array.isArray(data) || data.length === 0) return;

  const usuarioActivoId = localStorage.getItem("acopio_usuario_activo_id") || "";
  const dispositivoActualId = obtenerIdDispositivo();

  for (const cmd of data) {
    if (cmd.usuario_id && cmd.usuario_id !== usuarioActivoId) continue;
    if (cmd.dispositivo_id && cmd.dispositivo_id !== dispositivoActualId) continue;

    const yaEjecutado = await db.comandos_dispositivo.get(cmd.id);
    if (yaEjecutado?.ejecutado_local) continue;

    if (
      cmd.tipo_comando === "PURGAR_SINCRONIZADOS_ANTES_DE" &&
      cmd.fecha_corte
    ) {
      await purgarRegistrosSincronizadosAntesDe(cmd.fecha_corte, cmd.usuario_id || null);
      await db.comandos_dispositivo.put({
        ...cmd,
        ejecutado_local: true,
        ejecutado_en: new Date().toISOString()
      });
    }
  }
}

async function subirFotosPendientes() {
  if (!db.fotos_adjuntas) return 0;

  const todasFotos = await db.fotos_adjuntas.toArray();
  const pendientes = todasFotos.filter((f) => !f.synced && f.blob);
  let subidas = 0;

  for (const foto of pendientes) {
    const esPdf =
      foto.mime_type === "application/pdf" ||
      foto.blob?.type === "application/pdf" ||
      String(foto.nombre_archivo || "").toLowerCase().endsWith(".pdf");

    const extension = esPdf ? "pdf" : "jpg";
    const contentType = esPdf ? "application/pdf" : "image/jpeg";
    const ruta = `${foto.tipo_referencia || "GENERAL"}/${foto.referencia_id}/${foto.id}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from("comprobantes")
      .upload(ruta, foto.blob, {
        contentType,
        upsert: true
      });

    if (uploadError) {
      throw new Error(`Error al subir archivo ${foto.id}: ${uploadError.message}`);
    }

    const { data: pubData } = supabase.storage
      .from("comprobantes")
      .getPublicUrl(ruta);

    const fotoUrl = pubData?.publicUrl || "";

    const { error: errFotoTabla } = await supabase
      .from("fotos_adjuntas")
      .upsert(
        [
          {
            id: foto.id,
            referencia_id: foto.referencia_id,
            tipo_referencia: foto.tipo_referencia || "GENERAL",
            tipo_documento: foto.tipo_documento || "ADJUNTO",
            etiqueta: foto.etiqueta || "",
            nombre_archivo: foto.nombre_archivo || "",
            mime_type: foto.mime_type || contentType,
            fecha: fechaONull(foto.fecha),
            foto_url: fotoUrl,
            created_at: foto.created_at || new Date().toISOString()
          }
        ],
        { onConflict: "id" }
      );

    if (errFotoTabla) {
      throw new Error(
        `Error al subir registro de fotos_adjuntas ${foto.id}: ${errFotoTabla.message}`
      );
    }

    await db.fotos_adjuntas.update(foto.id, {
      foto_url: fotoUrl,
      synced: true
    });

    if (foto.tipo_referencia === "COMPRA" && foto.referencia_id) {
      const compra = await db.compras.get(foto.referencia_id);
      if (compra && !compra.foto_url) {
        await db.compras.update(foto.referencia_id, {
          foto_url: fotoUrl,
          synced: false,
          updated_at: new Date().toISOString()
        });
      }
    }

    subidas += 1;
  }

  return subidas;
}

export async function sincronizarConSupabase() {
  if (!navigator.onLine) {
    return {
      ok: false,
      syncedCount: 0,
      msg: "Sin conexión a internet. Los datos permanecen guardados localmente."
    };
  }

  const dispositivoId = obtenerIdDispositivo();
  await verificarDispositivoAutorizado(dispositivoId);
  await descargarUsuarios();

  let totalSubidos = 0;

  await subirFusionesPendientes();
  await descargarCatalogoProveedores();
  await ejecutarComandosRemotos();
  await descargarMovimientosBase();
  await registrarDispositivoYSesion(dispositivoId);

  await subirFotosPendientes();

  if (db.conceptos_gasto) {
    const conceptosPendientes = (await db.conceptos_gasto.toArray()).filter(
      (c) => !c.synced
    );
    if (conceptosPendientes.length > 0) {
      const payloadConceptos = conceptosPendientes.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        categoria: c.categoria || "GENERAL",
        cuenta_contable: c.cuenta_contable || "",
        activo: c.activo !== false,
        updated_at: c.updated_at || new Date().toISOString()
      }));

      const { error: errConceptos } = await supabase
        .from("conceptos_gasto")
        .upsert(payloadConceptos, { onConflict: "id" });

      if (errConceptos) {
        throw new Error(
          `Error al subir conceptos_gasto: ${errConceptos.message}`
        );
      }

      for (const c of conceptosPendientes) {
        await db.conceptos_gasto.update(c.id, { synced: true });
      }
      totalSubidos += conceptosPendientes.length;
    }
  }

  if (db.proveedores) {
    const provsPendientes = (await db.proveedores.toArray()).filter(
      (p) => !p.synced
    );
    if (provsPendientes.length > 0) {
      const payloadProvs = provsPendientes.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        alias: p.alias || "",
        telefono_wa: p.telefono_wa || "",
        dias_credito: Number(p.dias_credito) || 0,
        saldo_pendiente: Number(p.saldo_pendiente) || 0,
        saldo_a_favor: Number(p.saldo_a_favor) || 0,
        saldo_por_reembolsar: Number(p.saldo_por_reembolsar) || 0,
        activo: p.activo !== false,
        fusionado_en_id: p.fusionado_en_id || null,
        updated_at: p.updated_at || new Date().toISOString()
      }));

      const { error: errProvs } = await supabase
        .from("proveedores")
        .upsert(payloadProvs, { onConflict: "id" });

      if (errProvs) {
        throw new Error(`Error al subir proveedores: ${errProvs.message}`);
      }

      for (const p of provsPendientes) {
        await db.proveedores.update(p.id, { synced: true });
      }
      totalSubidos += provsPendientes.length;
    }
  }

  const todasCompras = await db.compras.toArray();
  const idsComprasExistentes = new Set(todasCompras.map((c) => c.id));
  const comprasPendientes = todasCompras.filter((c) => !c.synced);

  const todosDetalles = await db.detalle_compras.toArray();
  const idsComprasPendientes = new Set(comprasPendientes.map((c) => c.id));

  const detallesPendientes = todosDetalles.filter(
    (d) =>
      idsComprasPendientes.has(d.compra_id) &&
      idsComprasExistentes.has(d.compra_id)
  );

  if (comprasPendientes.length > 0) {
    const payloadCompras = comprasPendientes.map(normalizarCompraParaSupabase);
    const { error: errCompras } = await supabase
      .from("compras")
      .upsert(payloadCompras, { onConflict: "id" });

    if (errCompras) {
      throw new Error(`Error al subir compras: ${errCompras.message}`);
    }

    if (detallesPendientes.length > 0) {
      const IDS_PRODUCTOS_VALIDOS = new Set([
        "prod-1",
        "prod-2",
        "prod-3",
        "prod-4",
        "prod-5",
        "prod-6",
        "prod-7",
        "prod-8"
      ]);

      const payloadDetalles = detallesPendientes.map((d) => ({
        id: d.id,
        compra_id: d.compra_id,
        producto_id: IDS_PRODUCTOS_VALIDOS.has(d.producto_id)
          ? d.producto_id
          : "prod-8",
        producto_nombre: d.producto_nombre,
        kilos: Number(d.kilos) || 0,
        precio_kilo: Number(d.precio_kilo) || 0,
        subtotal: Number(d.subtotal) || 0
      }));

      const { error: errDetalles } = await supabase
        .from("detalle_compras")
        .upsert(payloadDetalles, { onConflict: "id" });

      if (errDetalles) {
        throw new Error(`Error al subir detalle_compras: ${errDetalles.message}`);
      }
    }

    for (const c of comprasPendientes) {
      await db.compras.update(c.id, { synced: true });
    }
    totalSubidos += comprasPendientes.length;
  }

  const todosGastos = db.gastos_caja_chica
    ? await db.gastos_caja_chica.toArray()
    : [];
  const idsGastosExistentes = new Set(todosGastos.map((g) => g.id));
  const gastosPendientes = todosGastos.filter((g) => !g.synced);

  if (gastosPendientes.length > 0 && db.gastos_caja_chica) {
    const payloadGastos = gastosPendientes.map(normalizarGastoParaSupabase);
    const { error: errGastos } = await supabase
      .from("gastos_caja_chica")
      .upsert(payloadGastos, { onConflict: "id" });

    if (errGastos) {
      throw new Error(`Error al subir gastos: ${errGastos.message}`);
    }

    if (db.detalle_gastos_caja_chica) {
      const idsGastosPendientes = new Set(gastosPendientes.map((g) => g.id));
      const todosDetallesGasto = await db.detalle_gastos_caja_chica.toArray();
      const detallesGastoPendientes = todosDetallesGasto.filter(
        (d) =>
          idsGastosPendientes.has(d.gasto_id) &&
          idsGastosExistentes.has(d.gasto_id)
      );

      if (detallesGastoPendientes.length > 0) {
        const payloadDetallesGasto = detallesGastoPendientes.map((d) => ({
          id: d.id,
          gasto_id: d.gasto_id,
          concepto: d.concepto,
          concepto_id: d.concepto_id || null,
          cuenta_contable: d.cuenta_contable || "",
          cantidad: Number(d.cantidad) || 0,
          precio_unitario: Number(d.precio_unitario) || 0,
          subtotal: Number(d.subtotal) || 0
        }));

        const { error: errDetGasto } = await supabase
          .from("detalle_gastos_caja_chica")
          .upsert(payloadDetallesGasto, { onConflict: "id" });

        if (errDetGasto) {
          throw new Error(
            `Error al subir detalle_gastos_caja_chica: ${errDetGasto.message}`
          );
        }
      }
    }

    for (const g of gastosPendientes) {
      await db.gastos_caja_chica.update(g.id, { synced: true });
    }
    totalSubidos += gastosPendientes.length;
  }

  if (db.pagos_abonos) {
    const abonosPendientes = (await db.pagos_abonos.toArray()).filter(
      (a) => !a.synced && !a.anulado
    );
    if (abonosPendientes.length > 0) {
      const payloadAbonos = abonosPendientes.map((a) => ({
        id: a.id,
        referencia_id: a.referencia_id,
        tipo_referencia: a.tipo_referencia || "COMPRA",
        proveedor_id: a.proveedor_id || null,
        monto: Number(a.monto) || 0,
        fecha_pago:
          fechaONull(a.fecha_pago) || new Date().toISOString().slice(0, 10),
        metodo_pago: a.metodo_pago || "EFECTIVO",
        referencia_pago: a.referencia_pago || "",
        notas: a.notas || "",
        usuario_id: a.usuario_id || null,
        usuario_nombre: a.usuario_nombre || "",
        updated_at: a.updated_at || new Date().toISOString()
      }));

      const { error: errAbonos } = await supabase
        .from("pagos_abonos")
        .upsert(payloadAbonos, { onConflict: "id" });

      if (errAbonos) {
        throw new Error(`Error al subir pagos_abonos: ${errAbonos.message}`);
      }

      for (const a of abonosPendientes) {
        await db.pagos_abonos.update(a.id, { synced: true });
      }
      totalSubidos += abonosPendientes.length;
    }
  }

  if (db.movimientos_proveedor) {
    const movsProvPendientes = (await db.movimientos_proveedor.toArray()).filter(
      (m) => !m.synced
    );
    if (movsProvPendientes.length > 0) {
      const payloadMovsProv = movsProvPendientes.map((m) => ({
        id: m.id,
        proveedor_id: m.proveedor_id,
        proveedor_nombre: m.proveedor_nombre || "",
        tipo_movimiento: m.tipo_movimiento,
        monto: Number(m.monto) || 0,
        monto_aplicado_favor: Number(m.monto_aplicado_favor) || 0,
        sobrante_reembolsar: Number(m.sobrante_reembolsar) || 0,
        fecha: fechaONull(m.fecha) || new Date().toISOString().slice(0, 10),
        metodo_pago: m.metodo_pago || "EFECTIVO",
        referencia_id: m.referencia_id || null,
        tipo_referencia: m.tipo_referencia || null,
        folio_origen: m.folio_origen || "",
        motivo: m.motivo || m.notas || "",
        notas: m.notas || m.motivo || "",
        usuario_id: m.usuario_id || null,
        usuario_nombre: m.usuario_nombre || "",
        updated_at: m.updated_at || new Date().toISOString()
      }));

      const { error: errMovsProv } = await supabase
        .from("movimientos_proveedor")
        .upsert(payloadMovsProv, { onConflict: "id" });

      if (errMovsProv) {
        throw new Error(
          `Error al subir movimientos_proveedor: ${errMovsProv.message}`
        );
      }

      for (const m of movsProvPendientes) {
        await db.movimientos_proveedor.update(m.id, { synced: true });
      }
      totalSubidos += movsProvPendientes.length;
    }
  }

  if (db.flujo_efectivo) {
    const flujosPendientes = (await db.flujo_efectivo.toArray()).filter(
      (f) => !f.synced
    );
    if (flujosPendientes.length > 0) {
      const payloadFlujos = flujosPendientes.map((f) => ({
        id: f.id,
        traspaso_id: f.traspaso_id || null,
        fecha: fechaONull(f.fecha),
        created_at: f.created_at || f.updated_at || new Date().toISOString(),
        usuario_id: f.usuario_id || null,
        usuario_nombre: f.usuario_nombre || "",
        usuario_destino_id: f.usuario_destino_id || null,
        usuario_destino_nombre: f.usuario_destino_nombre || "",
        usuario_origen_id: f.usuario_origen_id || null,
        usuario_origen_nombre: f.usuario_origen_nombre || "",
        tipo: f.tipo,
        estado_traspaso: f.estado_traspaso || null,
        origen_tipo: f.origen_tipo || "",
        referencia_externa: f.referencia_externa || "",
        motivo: f.motivo || "",
        referencia_id: f.referencia_id || null,
        tipo_referencia: f.tipo_referencia || null,
        concepto: f.concepto || "",
        monto: Number(f.monto) || 0,
        updated_at: f.updated_at || new Date().toISOString()
      }));

      const { error: errFlujos } = await supabase
        .from("flujo_efectivo")
        .upsert(payloadFlujos, { onConflict: "id" });

      if (errFlujos) {
        throw new Error(`Error al subir flujo_efectivo: ${errFlujos.message}`);
      }

      for (const f of flujosPendientes) {
        await db.flujo_efectivo.update(f.id, { synced: true });
      }
      totalSubidos += flujosPendientes.length;
    }
  }

  return {
    ok: true,
    syncedCount: totalSubidos,
    msg:
      totalSubidos > 0
        ? `Sincronizados ${totalSubidos} registros con Supabase.`
        : "Todo está sincronizado con Supabase."
  };
}

export async function exportarComprasCSVParaOdoo() {
  const compras = await db.compras.toArray();
  const detalles = await db.detalle_compras.toArray();

  const encabezados = [
    "folio_compra",
    "fecha",
    "proveedor",
    "producto",
    "kilos",
    "precio_kilo",
    "subtotal",
    "condicion",
    "metodo_pago",
    "estado_pago",
    "monto_pagado",
    "saldo_pendiente",
    "fecha_pago",
    "es_retroactivo",
    "motivo_retroactivo",
    "estado_revision_admin",
    "estado_factura",
    "folio_factura"
  ];

  const filas = [encabezados.join(",")];

  for (const compra of compras) {
    if (compra.cancelado || compra.estado_pago === "CANCELADA") continue;
    const renglones = detalles.filter((d) => d.compra_id === compra.id);

    for (const r of renglones) {
      const valores = [
        compra.folio,
        compra.fecha || "",
        compra.proveedor_nombre,
        r.producto_nombre,
        r.kilos,
        r.precio_kilo,
        r.subtotal,
        compra.condicion,
        compra.metodo_pago,
        compra.estado_pago,
        compra.monto_pagado ??
          (compra.estado_pago === "PAGADA"
            ? Math.abs(Number(compra.total) || 0)
            : 0),
        compra.saldo_pendiente ??
          (compra.estado_pago === "PAGADA"
            ? 0
            : Math.abs(Number(compra.total) || 0)),
        compra.fecha_pago || "",
        Boolean(compra.es_retroactivo),
        compra.motivo_retroactivo || "",
        compra.estado_revision_admin || "APROBADO",
        compra.estado_factura || "NO_REQUIERE",
        compra.folio_factura || ""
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