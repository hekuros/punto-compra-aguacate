import { supabase } from "./supabaseClient";
import AdminPanel from "./AdminPanel";
import React, { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import { db, inicializarDatosLocales, actualizarPrecioProducto } from "./db";
import {
  cancelarCompraConRazon,
  cancelarGastoConRazon,
  registrarRetiroDesdePDV,
  registrarRecepcionCajaGeneral,
  autenticarUsuarioPorPin,
  obtenerOCrearProveedor,
  registrarOperacionAguacate,
  registrarGastoCajaChica,
  crearTraspasoEfectivoQR,
  confirmarTraspasoEfectivoQR,
  calcularEfectivoEnMano,
  marcarFacturaRecibida,
  aprobarMovimientoRetroactivo,
  construirEnlaceWhatsApp,
  asegurarCatalogoConceptosGasto,
  guardarConceptoGasto,
  registrarAbonoParcial,
  registrarMovimientoProveedor,
  aplicarSaldoAFavorProveedor,
  registrarDevolucionProveedor,
  reembolsarSobranteAProveedor,
  fusionarProveedores,
  purgarRegistrosSincronizadosAntesDe,
  obtenerIdsUsuariosVisibles,
  evaluarPermisoCancelacion
} from "./operaciones";

import {
  sincronizarConSupabase,
  registrarDispositivoAlLogin,
  obtenerIdDispositivo
} from "./sync";

const STORAGE_USER_KEY = "acopio_usuario_activo_id";

function generarUUID() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function comprimirImagen(file, maxWidth = 800, quality = 0.65) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / (img.width || maxWidth));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round((img.width || maxWidth) * scale));
        canvas.height = Math.max(
          1,
          Math.round((img.height || maxWidth) * scale)
        );
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            const finalBlob = blob || file;
            resolve({
              blob: finalBlob,
              mimeType: "image/jpeg",
              previewUrl: URL.createObjectURL(finalBlob)
            });
          },
          "image/jpeg",
          quality
        );
      };
      img.onerror = () => reject(new Error("No se pudo procesar la imagen."));
      img.src = ev.target.result;
    };
    reader.onerror = () => reject(new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(file);
  });
}

function esArchivoPDF(file) {
  if (!file) return false;
  return (
    file.type === "application/pdf" ||
    String(file.name || "").toLowerCase().endsWith(".pdf")
  );
}

function estaCancelado(item) {
  return Boolean(item?.cancelado || item?.estado_pago === "CANCELADA");
}

function esFacturaPendienteActiva(item) {
  return !estaCancelado(item) && item?.estado_factura === "PENDIENTE_FACTURA";
}

export default function App() {
  const [permisosCancelacionMapa, setPermisosCancelacionMapa] = useState({});
  const [modoAdminWeb, setModoAdminWeb] = useState(
    () => new URLSearchParams(window.location.search).get("admin") === "1"
  );
  const hoyISO = new Date().toISOString().slice(0, 10);

  // Salida de efectivo desde PDV hacia este sistema
  const [pdvMonto, setPdvMonto] = useState("");
  const [pdvReferencia, setPdvReferencia] = useState("");
  const [pdvMotivo, setPdvMotivo] = useState("");
  const [pdvFecha, setPdvFecha] = useState(hoyISO);

  // Recepción de efectivo desde caja general del negocio (Admin)
  const [cajaGenMonto, setCajaGenMonto] = useState("");
  const [cajaGenReferencia, setCajaGenReferencia] = useState("");
  const [cajaGenMotivo, setCajaGenMotivo] = useState("");
  const [cajaGenFecha, setCajaGenFecha] = useState(hoyISO);

  const [tab, setTab] = useState("nueva");
  const [usuarios, setUsuarios] = useState([]);
  const [usuarioActual, setUsuarioActual] = useState(null);

  const [loginUsuarioId, setLoginUsuarioId] = useState("");
  const [loginPin, setLoginPin] = useState("");
  const [loginError, setLoginError] = useState("");

  const [productos, setProductos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [historialCompras, setHistorialCompras] = useState([]);
  const [historialGastos, setHistorialGastos] = useState([]);
  const [detallesGastosMapa, setDetallesGastosMapa] = useState({});
  const [adjuntosMapa, setAdjuntosMapa] = useState({});
  const [movimientosCaja, setMovimientosCaja] = useState([]);
  const [resumenEfectivo, setResumenEfectivo] = useState({
    entradas: 0,
    traspasosRecibidos: 0,
    traspasosEnviados: 0,
    salidasComprasEfectivo: 0,
    salidasGastosEfectivo: 0,
    salidasAbonosEfectivo: 0,
    salidasAnticiposExcedentes: 0,
    disponible: 0
  });
  const [paginaCompras, setPaginaCompras] = useState(1);
		const [paginaGastos, setPaginaGastos] = useState(1);
		const TAMANO_PAGINA_HISTORIAL = 15;
		const [soloPendientesFactura, setSoloPendientesFactura] = useState(false);
		const [filtroUsuarioHistorial, setFiltroUsuarioHistorial] = useState("TODOS");

		useEffect(() => {
				setPaginaCompras(1);
				setPaginaGastos(1);
		}, [tab, filtroUsuarioHistorial, soloPendientesFactura, usuarioActual?.id]);
		

  // Estados Bloque B (Conceptos, Abonos parciales, Anticipos / Excedentes)
  const [conceptosGasto, setConceptosGasto] = useState([]);
  const [pagosAbonos, setPagosAbonos] = useState([]);
  const [movimientosProveedor, setMovimientosProveedor] = useState([]);

  const [nuevoConceptoNombre, setNuevoConceptoNombre] = useState("");
  const [nuevoConceptoCategoria, setNuevoConceptoCategoria] = useState("OPERACION");
  const [nuevoConceptoCuenta, setNuevoConceptoCuenta] = useState("");
  const [conceptoGastoSeleccionadoId, setConceptoGastoSeleccionadoId] = useState("");
  const [gastoCuentaContable, setGastoCuentaContable] = useState("");

  const [itemParaCancelar, setItemParaCancelar] = useState(null); // { tipo: "compra" | "gasto", item, fueraVentana }
  const [razonCancelacion, setRazonCancelacion] = useState("");

  const [abonoTarget, setAbonoTarget] = useState(null);
  const [abonoMonto, setAbonoMonto] = useState("");
  const [abonoFecha, setAbonoFecha] = useState(hoyISO);
  const [abonoMetodo, setAbonoMetodo] = useState("EFECTIVO");
  const [abonoReferencia, setAbonoReferencia] = useState("");
  const [abonoNotas, setAbonoNotas] = useState("");

  const [provSaldoId, setProvSaldoId] = useState("");
  const [tipoMovProv, setTipoMovProv] = useState("ANTICIPO");
  const [montoMovProv, setMontoMovProv] = useState("");
  const [fechaMovProv, setFechaMovProv] = useState(hoyISO);
  const [metodoMovProv, setMetodoMovProv] = useState("EFECTIVO");
  const [notasMovProv, setNotasMovProv] = useState("");

  // Estados para Devolución de saldo a favor recibida del proveedor
  const [devProvId, setDevProvId] = useState("");
  const [devMonto, setDevMonto] = useState("");
  const [devFecha, setDevFecha] = useState(hoyISO);
  const [devMetodo, setDevMetodo] = useState("EFECTIVO");
  const [devReferencia, setDevReferencia] = useState("");
  const [devMotivo, setDevMotivo] = useState("");

  // Estados para Reembolso de sobrante al proveedor
  const [reembProvId, setReembProvId] = useState("");
  const [reembMonto, setReembMonto] = useState("");
  const [reembFecha, setReembFecha] = useState(hoyISO);
  const [reembMetodo, setReembMetodo] = useState("TRANSFERENCIA");
  const [reembReferencia, setReembReferencia] = useState("");
  const [reembMotivo, setReembMotivo] = useState("");

  const [proveedorIdSel, setProveedorIdSel] = useState("");
  const [proveedorNombre, setProveedorNombre] = useState("");
  const [mostrarListaProv, setMostrarListaProv] = useState(false);
  const [telefonoWa, setTelefonoWa] = useState("");
  const [condicion, setCondicion] = useState("CONTADO");
  const [metodoPago, setMetodoPago] = useState("EFECTIVO");
  const [fechaOperacion, setFechaOperacion] = useState(hoyISO);
  const [motivoRetroactivo, setMotivoRetroactivo] = useState("");
  const [requiereFactura, setRequiereFactura] = useState(false);

  const [busquedaProv, setBusquedaProv] = useState("");
  const [nuevoProvNombre, setNuevoProvNombre] = useState("");
  const [nuevoProvTel, setNuevoProvTel] = useState("");

  const [kilosPorProducto, setKilosPorProducto] = useState({});
  const [preciosPorProducto, setPreciosPorProducto] = useState({});
  const [productosExtra, setProductosExtra] = useState([]);

  const [tipoDocActual, setTipoDocActual] = useState("PRODUCTO");
  const [etiquetaDocActual, setEtiquetaDocActual] = useState("");
  const [fotosBorrador, setFotosBorrador] = useState([]);

  const [gastoProveedor, setGastoProveedor] = useState("");
  const [gastoCategoria, setGastoCategoria] = useState("COMBUSTIBLE");
  const [gastoRenglones, setGastoRenglones] = useState([
    { id: generarUUID(), concepto: "", cantidad: "1", precio_unitario: "" }
  ]);
  const [gastoMetodoPago, setGastoMetodoPago] = useState("EFECTIVO");
  const [gastoFecha, setGastoFecha] = useState(hoyISO);
  const [gastoMotivoRetro, setGastoMotivoRetro] = useState("");
  const [gastoRequiereFactura, setGastoRequiereFactura] = useState(false);
  const [gastoPagadoAlInstante, setGastoPagadoAlInstante] = useState(true);

  const [traspasoDestinoId, setTraspasoDestinoId] = useState("");
  const [traspasoMonto, setTraspasoMonto] = useState("");
  const [traspasoConcepto, setTraspasoConcepto] = useState("Corte / Traspaso");
  const [qrImagenUrl, setQrImagenUrl] = useState("");
  const [qrPayloadGenerado, setQrPayloadGenerado] = useState("");
  const [qrEntradaTexto, setQrEntradaTexto] = useState("");
  const [escaneandoQR, setEscaneandoQR] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const syncEnCursoRef = useRef(false);
  const usuarioActualRef = useRef(null);
  usuarioActualRef.current = usuarioActual;

  const [mensajeAviso, setMensajeAviso] = useState("");
  const [syncStatus, setSyncStatus] = useState({ syncing: false, msg: "" });
  const [ultimaCompra, setUltimaCompra] = useState(null);

  const [provOrigenId, setProvOrigenId] = useState("");
  const [provDestinoId, setProvDestinoId] = useState("");
  const [fechaCortePurga, setFechaCortePurga] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [resumenPurga, setResumenPurga] = useState("");

  useEffect(() => {
    inicializarSesion();
    return () => detenerCamaraQR();
  }, []);

  useEffect(() => {
    if (usuarioActual) {
      cargarDatos(usuarioActual);
      const otro = usuarios.find((u) => u.id !== usuarioActual.id);
      setTraspasoDestinoId((prev) =>
        prev && prev !== usuarioActual.id ? prev : otro?.id || ""
      );
    }
  }, [usuarioActual, usuarios]);

  useEffect(() => {
    if (!usuarioActual?.id || modoAdminWeb) return;

    const ejecutarAutoSync = () => {
      if (navigator.onLine && document.visibilityState === "visible") {
        handleSincronizar(true);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        ejecutarAutoSync();
      }
    };

    window.addEventListener("online", ejecutarAutoSync);
    document.addEventListener("visibilitychange", onVisibility);
    const intervalo = setInterval(ejecutarAutoSync, 3 * 60 * 1000);

    return () => {
      window.removeEventListener("online", ejecutarAutoSync);
      document.removeEventListener("visibilitychange", onVisibility);
      clearInterval(intervalo);
    };
  }, [usuarioActual?.id, modoAdminWeb]);

  function detenerCamaraQR() {
    setEscaneandoQR(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }

  async function inicializarSesion() {
    await inicializarDatosLocales();

    if (navigator.onLine && db.usuarios) {
      try {
        const { data, error } = await supabase
          .from("usuarios")
          .select("id, nombre, pin, rol, supervisor_id, activo, updated_at");

        if (error) {
          console.warn("Supabase usuarios error:", error.message);
        } else if (Array.isArray(data) && data.length > 0) {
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
      } catch (err) {
        console.warn("Error descargando usuarios al iniciar:", err);
      }
    }

    const listaUsuarios = db.usuarios ? await db.usuarios.toArray() : [];
    const activos = listaUsuarios.filter((u) => u.activo !== false);
    setUsuarios(activos);

    const guardadoId = localStorage.getItem(STORAGE_USER_KEY);
    if (guardadoId) {
      const encontrado = activos.find((u) => u.id === guardadoId);
      if (encontrado) {
        if (navigator.onLine) {
          try {
            const resDisp = await registrarDispositivoAlLogin(encontrado);
            if (!resDisp.ok && resDisp.bloqueado) {
              localStorage.removeItem(STORAGE_USER_KEY);
              setUsuarioActual(null);
              setLoginError(resDisp.motivo);
              if (activos.length > 0) setLoginUsuarioId(activos[0].id);
              return;
            }
          } catch (err) {
            console.warn(
              "No se pudo verificar dispositivo al arrancar:",
              err.message
            );
          }
        }
        setUsuarioActual(encontrado);
        return;
      }
    }

    if (activos.length > 0) {
      setLoginUsuarioId(activos[0].id);
    }
  }

  async function handleIniciarSesion(e) {
    e.preventDefault();
    setLoginError("");
    try {
      const user = await autenticarUsuarioPorPin(loginUsuarioId, loginPin);

      if (navigator.onLine) {
        const resDisp = await registrarDispositivoAlLogin(user);
        if (!resDisp.ok && resDisp.bloqueado) {
          localStorage.removeItem(STORAGE_USER_KEY);
          setUsuarioActual(null);
          setLoginError(resDisp.motivo);
          return;
        }
      }

      localStorage.setItem(STORAGE_USER_KEY, user.id);
      setUsuarioActual(user);
      setLoginPin("");
    } catch (err) {
      setLoginError(err.message);
    }
  }

  function handleCerrarSesion() {
    detenerCamaraQR();
    localStorage.removeItem(STORAGE_USER_KEY);
    setUsuarioActual(null);
    setLoginPin("");
    setLoginError("");
    setMensajeAviso("");
    setHistorialCompras([]);
    setHistorialGastos([]);
    setAdjuntosMapa({});
    setMovimientosCaja([]);
    if (usuarios.length > 0) {
      setLoginUsuarioId(usuarios[0].id);
    }
  }

  async function cargarDatos(usuario = usuarioActual) {
    if (!usuario) return;

    const prods = await db.productos.orderBy("orden").toArray();
    setProductos(prods);

    setPreciosPorProducto((prev) => {
      const next = { ...prev };
      prods.forEach((p) => {
        if (next[p.id] === undefined) {
          next[p.id] = p.precio_base_hoy;
        }
      });
      return next;
    });

    const provs = await db.proveedores.toArray();
    const provsActivos = provs
      .filter((p) => p.activo !== false)
      .sort((a, b) =>
        String(a.nombre || "").localeCompare(String(b.nombre || ""))
      );
    setProveedores(provsActivos);

    const listaConceptos = await asegurarCatalogoConceptosGasto();
    setConceptosGasto(listaConceptos.filter((c) => c.activo !== false));

    if (db.pagos_abonos) {
      const listaAbonos = await db.pagos_abonos.toArray();
      setPagosAbonos(listaAbonos.filter((a) => !a.anulado));
    }

    if (db.movimientos_proveedor) {
      const listaMovsProv = await db.movimientos_proveedor.toArray();
      listaMovsProv.sort((a, b) =>
        (b.updated_at || b.fecha || "").localeCompare(
          a.updated_at || a.fecha || ""
        )
      );
      setMovimientosProveedor(listaMovsProv);
    }

    const esAdmin = usuario.rol === "admin";
    const idsVisibles = await obtenerIdsUsuariosVisibles(usuario);
    const esVisible = (registro) => {
      if (idsVisibles === null) return true;
      return idsVisibles.includes(registro.usuario_id);
    };

    const todasCompras = await db.compras.toArray();
    const comprasUsuario = todasCompras.filter(esVisible);

    comprasUsuario.sort((a, b) =>
      (b.fecha_captura || b.updated_at || b.fecha || "").localeCompare(
        a.fecha_captura || a.updated_at || a.fecha || ""
      )
    );
    setHistorialCompras(comprasUsuario.slice(0, 500));

    const todosGastos = db.gastos_caja_chica
      ? await db.gastos_caja_chica.toArray()
      : [];
    const gastosUsuario = todosGastos.filter(esVisible);

    gastosUsuario.sort((a, b) =>
      (b.fecha_captura || b.updated_at || b.fecha || "").localeCompare(
        a.fecha_captura || a.updated_at || a.fecha || ""
      )
    );
    setHistorialGastos(gastosUsuario.slice(0, 500));

    const todosDetallesGasto = db.detalle_gastos_caja_chica
      ? await db.detalle_gastos_caja_chica.toArray()
      : [];
    const mapa = {};
    for (const det of todosDetallesGasto) {
      if (!mapa[det.gasto_id]) mapa[det.gasto_id] = [];
      mapa[det.gasto_id].push(det);
    }
    setDetallesGastosMapa(mapa);

    const todasFotos = db.fotos_adjuntas
      ? await db.fotos_adjuntas.toArray()
      : [];
    const mapaAdjuntos = {};
    for (const f of todasFotos) {
      const url =
        f.foto_url ||
        (f.blob instanceof Blob ? URL.createObjectURL(f.blob) : "");
      const esPdf =
        f.mime_type === "application/pdf" ||
        f.blob?.type === "application/pdf" ||
        String(f.nombre_archivo || f.foto_url || "")
          .toLowerCase()
          .endsWith(".pdf");

      if (!mapaAdjuntos[f.referencia_id]) {
        mapaAdjuntos[f.referencia_id] = [];
      }
      mapaAdjuntos[f.referencia_id].push({
        ...f,
        urlMostrar: url,
        esPdf
      });
    }
    setAdjuntosMapa(mapaAdjuntos);

    const flujos = await db.flujo_efectivo.toArray();
    const movsUsuario = flujos
      .filter(esVisible)
      .sort((a, b) =>
        (b.updated_at || b.fecha || "").localeCompare(
          a.updated_at || a.fecha || ""
        )
      );
    setMovimientosCaja(movsUsuario.slice(0, 30));

    const mapaPermisos = {};
    for (const c of comprasUsuario) {
      mapaPermisos[c.id] = await evaluarPermisoCancelacion(c, usuario);
    }
    for (const g of gastosUsuario) {
      mapaPermisos[g.id] = await evaluarPermisoCancelacion(g, usuario);
    }
    setPermisosCancelacionMapa(mapaPermisos);

    const efectivo = await calcularEfectivoEnMano(esAdmin ? null : usuario.id);
    setResumenEfectivo(efectivo);
  }

  function seleccionarProveedor(prov) {
    setProveedorIdSel(prov.id);
    setProveedorNombre(prov.nombre);
    setTelefonoWa(prov.telefono_wa || "");
    setMostrarListaProv(false);
  }

  async function handleCrearProveedorRapido(nombreTexto, telTexto = "") {
    try {
      const prov = await obtenerOCrearProveedor({
        nombre: nombreTexto,
        telefono_wa: telTexto
      });
      await cargarDatos();
      seleccionarProveedor(prov);
      return prov;
    } catch (err) {
      alert(err.message);
      return null;
    }
  }

  async function handleRegistrarRetiroPDV(e) {
    e.preventDefault();
    try {
      const mov = await registrarRetiroDesdePDV({
        usuario: usuarioActual,
        monto: Number(pdvMonto) || 0,
        referenciaExterna: pdvReferencia,
        motivo: pdvMotivo,
        fechaOperacion: pdvFecha
      });
      setPdvMonto("");
      setPdvReferencia("");
      setPdvMotivo("");
      setPdvFecha(hoyISO);
      alert(
        `Salida desde PDV registrada (+$${Number(mov.monto).toFixed(2)}) en tu caja.`
      );
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleRegistrarRecepcionCajaGeneral(e) {
    e.preventDefault();
    try {
      const mov = await registrarRecepcionCajaGeneral({
        usuario: usuarioActual,
        monto: Number(cajaGenMonto) || 0,
        referenciaExterna: cajaGenReferencia,
        motivo: cajaGenMotivo,
        fechaOperacion: cajaGenFecha
      });
      setCajaGenMonto("");
      setCajaGenReferencia("");
      setCajaGenMotivo("");
      setCajaGenFecha(hoyISO);
      alert(
        `Recepción desde Caja General registrada (+$${Number(mov.monto).toFixed(2)}).`
      );
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleAltaProveedorTab(e) {
    e.preventDefault();
    const prov = await handleCrearProveedorRapido(nuevoProvNombre, nuevoProvTel);
    if (prov) {
      setNuevoProvNombre("");
      setNuevoProvTel("");
      alert(`Proveedor "${prov.nombre}" guardado.`);
    }
  }

  function handleSeleccionConceptoCatalogo(idElegido) {
    setConceptoGastoSeleccionadoId(idElegido);
    const encontrado = conceptosGasto.find((c) => c.id === idElegido);
    if (!encontrado) {
      setGastoCuentaContable("");
      return;
    }
    if (encontrado.categoria) {
      setGastoCategoria(encontrado.categoria);
    }
    setGastoCuentaContable(encontrado.cuenta_contable || "");
    setGastoRenglones((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: generarUUID(),
            concepto: encontrado.nombre,
            concepto_id: encontrado.id,
            cuenta_contable: encontrado.cuenta_contable || "",
            cantidad: "1",
            precio_unitario: ""
          }
        ];
      }
      const primero = prev[0];
      const actualizado = {
        ...primero,
        concepto: encontrado.nombre,
        concepto_id: encontrado.id,
        cuenta_contable: encontrado.cuenta_contable || ""
      };
      return [actualizado, ...prev.slice(1)];
    });
  }

  async function handleGuardarConceptoCatalogo() {
    try {
      const guardado = await guardarConceptoGasto({
        nombre: nuevoConceptoNombre,
        categoria: nuevoConceptoCategoria,
        cuenta_contable: nuevoConceptoCuenta
      });
      setNuevoConceptoNombre("");
      setNuevoConceptoCuenta("");
      await cargarDatos();
      setConceptoGastoSeleccionadoId(guardado.id);
      setGastoCategoria(guardado.categoria);
      setGastoCuentaContable(guardado.cuenta_contable || "");
      alert(`Concepto "${guardado.nombre}" guardado en el catálogo.`);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleConfirmarCancelacion(e) {
    e.preventDefault();
    if (!itemParaCancelar) return;

    try {
      if (!razonCancelacion.trim()) {
        alert("La razón de cancelación es obligatoria.");
        return;
      }

      if (itemParaCancelar.tipo === "compra") {
        await cancelarCompraConRazon(
          itemParaCancelar.item.id,
          razonCancelacion,
          usuarioActual
        );
        setMensajeAviso(`Compra ${itemParaCancelar.item.folio} cancelada.`);
      } else {
        await cancelarGastoConRazon(
          itemParaCancelar.item.id,
          razonCancelacion,
          usuarioActual
        );
        setMensajeAviso(`Gasto ${itemParaCancelar.item.folio} cancelado.`);
      }

      setItemParaCancelar(null);
      setRazonCancelacion("");
      await cargarDatos(usuarioActual);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleConfirmarAbono(e) {
    e.preventDefault();
    if (!abonoTarget) return;
    try {
      const res = await registrarAbonoParcial({
        usuario: usuarioActual,
        tipoReferencia: abonoTarget.tipo,
        referenciaId: abonoTarget.item.id,
        monto: Number(abonoMonto),
        fechaPago: abonoFecha,
        metodoPago: abonoMetodo,
        referenciaPago: abonoReferencia,
        notas: abonoNotas
      });
      setAbonoTarget(null);
      setAbonoMonto("");
      setAbonoReferencia("");
      setAbonoNotas("");
      await cargarDatos();
      if (res?.excedente > 0) {
        alert(
          `Abono registrado y se generó un excedente automático de $${Number(res.excedente).toFixed(2)} a favor del proveedor.`
        );
      } else {
        alert("Abono parcial registrado y saldo actualizado.");
      }
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleRegistrarMovProveedor(e) {
    e.preventDefault();
    try {
      const res = await registrarMovimientoProveedor({
        usuario: usuarioActual,
        proveedorId: provSaldoId,
        tipoMovimiento: tipoMovProv,
        monto: Number(montoMovProv),
        fechaOperacion: fechaMovProv,
        metodoPago: metodoMovProv,
        notas: notasMovProv
      });
      setMontoMovProv("");
      setNotasMovProv("");
      await cargarDatos();
      alert(
        `Movimiento registrado. Nuevo saldo a favor: $${res.saldo_a_favor.toFixed(2)}`
      );
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleRegistrarDevolucionProveedor(e) {
    e.preventDefault();
    try {
      const res = await registrarDevolucionProveedor({
        usuario: usuarioActual,
        proveedorId: devProvId,
        montoRecibido: Number(devMonto),
        fechaOperacion: devFecha,
        metodoPago: devMetodo,
        referenciaOrigenId: devReferencia,
        motivo: devMotivo
      });
      setDevProvId("");
      setDevMonto("");
      setDevReferencia("");
      setDevMotivo("");
      await cargarDatos();

      const msgExtra =
        res.sobrantePorReembolsar > 0
          ? ` Se generó un sobrante por reembolsar al proveedor de $${res.sobrantePorReembolsar.toFixed(2)}.`
          : "";
      alert(
        `Devolución registrada (aplicado a saldo a favor: $${res.aplicadoASaldoFavor.toFixed(2)}).${msgExtra}`
      );
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleReembolsarSobranteProveedor(e) {
    e.preventDefault();
    try {
      await reembolsarSobranteAProveedor({
        usuario: usuarioActual,
        proveedorId: reembProvId,
        montoReembolso: Number(reembMonto),
        fechaOperacion: reembFecha,
        metodoPago: reembMetodo,
        referenciaSobranteId: reembReferencia,
        motivo: reembMotivo
      });
      setReembProvId("");
      setReembMonto("");
      setReembReferencia("");
      setReembMotivo("");
      await cargarDatos();
      alert("Reembolso al proveedor registrado correctamente.");
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleAplicarSaldo(tipoReferencia, item) {
    if (!item.proveedor_id || item.proveedor_id === "PROV-GENERICO") {
      alert("Este movimiento no tiene un proveedor específico con saldo a favor.");
      return;
    }
    try {
      const res = await aplicarSaldoAFavorProveedor({
        usuario: usuarioActual,
        proveedorId: item.proveedor_id,
        tipoReferencia,
        referenciaId: item.id
      });
      await cargarDatos();
      alert(`Se aplicaron $${res.montoAplicado.toFixed(2)} de saldo a favor.`);
    } catch (err) {
      alert(err.message);
    }
  }

  function handlePrecioChange(prodId, valor) {
    const valNum = Number(valor) || 0;
    setPreciosPorProducto((prev) => ({ ...prev, [prodId]: valNum }));
    actualizarPrecioProducto(prodId, valNum);
  }

  function agregarRenglonExtra() {
    setProductosExtra((prev) => [
      ...prev,
      { id: generarUUID(), nombre: "", kilos: "", precio_kilo: "" }
    ]);
  }

  function actualizarRenglonExtra(id, campo, valor) {
    setProductosExtra((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [campo]: valor } : item))
    );
  }

  function eliminarRenglonExtra(id) {
    setProductosExtra((prev) => prev.filter((item) => item.id !== id));
  }

  function agregarRenglonGasto() {
    setGastoRenglones((prev) => [
      ...prev,
      {
        id: generarUUID(),
        concepto: "",
        concepto_id: conceptoGastoSeleccionadoId || null,
        cuenta_contable: gastoCuentaContable || "",
        cantidad: "1",
        precio_unitario: ""
      }
    ]);
  }

  function actualizarRenglonGasto(id, campo, valor) {
    setGastoRenglones((prev) =>
      prev.map((r) => (r.id === id ? { ...r, [campo]: valor } : r))
    );
  }

  function eliminarRenglonGasto(id) {
    setGastoRenglones((prev) =>
      prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)
    );
  }

  function calcularTotalGasto() {
    return gastoRenglones.reduce((acc, r) => {
      const cant = Number(r.cantidad) || 0;
      const precio = Number(r.precio_unitario) || 0;
      return acc + cant * precio;
    }, 0);
  }

  async function handleAgregarFoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      if (esArchivoPDF(file)) {
        const pdfBlob = new Blob([await file.arrayBuffer()], {
          type: "application/pdf"
        });
        setFotosBorrador((prev) => [
          ...prev,
          {
            id: generarUUID(),
            tipo_documento: tipoDocActual,
            etiqueta: etiquetaDocActual.trim() || file.name,
            nombre_archivo: file.name,
            mime_type: "application/pdf",
            es_pdf: true,
            blob: pdfBlob,
            previewUrl: ""
          }
        ]);
      } else {
        const comprimida = await comprimirImagen(file, 800, 0.65);
        setFotosBorrador((prev) => [
          ...prev,
          {
            id: generarUUID(),
            tipo_documento: tipoDocActual,
            etiqueta: etiquetaDocActual.trim(),
            nombre_archivo: file.name,
            mime_type: comprimida.mimeType,
            es_pdf: false,
            blob: comprimida.blob,
            previewUrl: comprimida.previewUrl
          }
        ]);
      }
      setEtiquetaDocActual("");
    } catch (err) {
      alert(err.message);
    } finally {
      e.target.value = "";
    }
  }

  function quitarFotoBorrador(id) {
    setFotosBorrador((prev) => prev.filter((f) => f.id !== id));
  }

  function renderBloqueAdjuntos() {
    return (
      <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5">
        <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
          Fotos y Documentos Adjuntos ({fotosBorrador.length})
        </h2>

        <div className="grid grid-cols-2 gap-2">
          <select
            value={tipoDocActual}
            onChange={(e) => setTipoDocActual(e.target.value)}
            className="p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
          >
            <option value="PRODUCTO">Foto Producto</option>
            <option value="RECIBO">Recibo / Ticket</option>
            <option value="GARANTIA">Garantía</option>
            <option value="FACTURA">Factura</option>
            <option value="OTRO">Otro Documento</option>
          </select>

          <input
            type="text"
            placeholder="Etiqueta (ej. Caja 1, Nota)"
            value={etiquetaDocActual}
            onChange={(e) => setEtiquetaDocActual(e.target.value)}
            className="p-2 text-xs border border-slate-300 rounded-lg"
          />
        </div>

        <label className="block w-full text-center bg-slate-100 hover:bg-slate-200 border border-dashed border-slate-400 text-slate-700 font-semibold py-2 rounded-lg text-xs cursor-pointer">
          + Tomar o seleccionar foto / PDF
          <input
            type="file"
            accept="image/*,application/pdf"
            capture="environment"
            onChange={handleAgregarFoto}
            className="hidden"
          />
        </label>

        {fotosBorrador.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
            {fotosBorrador.map((f) => (
              <div
                key={f.id}
                className="border border-slate-200 rounded-lg p-1 bg-slate-50 flex flex-col gap-1 min-w-0"
              >
                {f.es_pdf ? (
                  <div className="w-full h-20 rounded bg-red-50 border border-red-200 flex flex-col items-center justify-center text-red-700">
                    <span className="text-xs font-extrabold">PDF</span>
                    <span className="text-[9px] px-1 truncate max-w-full">
                      {f.nombre_archivo || "documento.pdf"}
                    </span>
                  </div>
                ) : (
                  <img
                    src={f.previewUrl}
                    alt={f.tipo_documento}
                    className="w-full max-w-full max-h-28 object-cover rounded"
                  />
                )}
                <div className="text-[10px] font-bold text-slate-700 truncate">
                  {f.tipo_documento}
                </div>
                {f.etiqueta && (
                  <div className="text-[10px] text-slate-500 truncate">
                    {f.etiqueta}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => quitarFotoBorrador(f.id)}
                  className="text-[10px] text-red-600 font-bold text-center"
                >
                  Eliminar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  function renderAdjuntosGuardados(referenciaId) {
    const lista = adjuntosMapa[referenciaId] || [];
    if (lista.length === 0) return null;

    return (
      <div className="pt-1 space-y-1.5 max-w-full overflow-hidden">
        <div className="text-[11px] font-bold text-slate-500">
          Adjuntos guardados ({lista.length}):
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {lista.map((adj) => (
            <div
              key={adj.id}
              className="border border-slate-200 rounded-lg p-1.5 bg-slate-50 space-y-1 min-w-0"
            >
              {adj.esPdf ? (
                <a
                  href={adj.urlMostrar || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-24 rounded bg-red-50 border border-red-200 flex flex-col items-center justify-center text-red-700 text-[10px] font-bold px-1"
                >
                  <span>PDF</span>
                  <span className="truncate max-w-full">
                    {adj.nombre_archivo || "Abrir PDF"}
                  </span>
                </a>
              ) : adj.urlMostrar ? (
                <a
                  href={adj.urlMostrar}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block w-full max-w-full overflow-hidden rounded bg-slate-100"
                  style={{ width: "100%", maxWidth: "100%", overflow: "hidden" }}
                >
                  <img
                    src={adj.urlMostrar}
                    alt={adj.tipo_documento || "Adjunto"}
                    className="w-full max-w-full h-auto max-h-56 object-contain rounded block mx-auto"
                    style={{
                      width: "100%",
                      maxWidth: "100%",
                      height: "auto",
                      maxHeight: "220px",
                      objectFit: "contain",
                      display: "block"
                    }}
                  />
                </a>
              ) : (
                <div className="w-full h-24 rounded bg-slate-200 flex items-center justify-center text-[10px] text-slate-500">
                  Sin vista
                </div>
              )}

              <div className="text-[10px] font-bold text-slate-700 truncate">
                {adj.tipo_documento || "ADJUNTO"}
              </div>
              {adj.etiqueta && (
                <div className="text-[9px] text-slate-500 truncate">
                  {adj.etiqueta}
                </div>
              )}
              <div className="text-[9px] text-slate-500">
                {adj.synced ? "Subido" : "Pendiente sync"}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  function calcularTotalNota() {
    const totalBase = productos.reduce((acc, p) => {
      const kg = Number(kilosPorProducto[p.id]) || 0;
      const precio = Number(preciosPorProducto[p.id]) || 0;
      return acc + kg * precio;
    }, 0);

    const totalExtra = productosExtra.reduce((acc, item) => {
      const kg = Number(item.kilos) || 0;
      const precio = Number(item.precio_kilo) || 0;
      return acc + kg * precio;
    }, 0);

    return totalBase + totalExtra;
  }

  async function guardarFotosDeReferencia(referenciaId, tipoReferencia, fechaRef) {
    if (!db.fotos_adjuntas || fotosBorrador.length === 0) return;

    const registros = fotosBorrador.map((f) => ({
      id: f.id,
      referencia_id: referenciaId,
      tipo_referencia: tipoReferencia,
      tipo_documento: f.tipo_documento,
      etiqueta: f.etiqueta,
      nombre_archivo: f.nombre_archivo || "",
      mime_type: f.mime_type || "image/jpeg",
      fecha: fechaRef,
      blob: f.blob,
      foto_url: "",
      synced: false,
      created_at: new Date().toISOString()
    }));

    await db.fotos_adjuntas.bulkAdd(registros);
  }

  async function handleGuardarCompra(e) {
    e.preventDefault();
    if (!proveedorNombre.trim()) {
      alert("Escribe o selecciona un proveedor.");
      return;
    }

    const renglonesBase = productos.map((p) => ({
      producto_id: p.id,
      producto: p.nombre,
      kilos: Number(kilosPorProducto[p.id]) || 0,
      precio_kilo: Number(preciosPorProducto[p.id]) || 0
    }));

    const renglonesAdicionales = productosExtra
      .filter(
        (item) =>
          String(item.nombre || "").trim() && (Number(item.kilos) || 0) > 0
      )
      .map((item) => ({
        producto_id: `extra-${item.id}`,
        producto: String(item.nombre).trim(),
        kilos: Number(item.kilos) || 0,
        precio_kilo: Number(item.precio_kilo) || 0
      }));

    try {
      const { compra, detalles } = await registrarOperacionAguacate({
        usuario: usuarioActual,
        proveedorId: proveedorIdSel || undefined,
        proveedorNombre,
        telefonoWa,
        condicion,
        metodoPago,
        renglonesEntrada: [...renglonesBase, ...renglonesAdicionales],
        fechaOperacion,
        motivoRetroactivo,
        requiereFactura
      });

      await guardarFotosDeReferencia(compra.id, "COMPRA", compra.fecha);

      setUltimaCompra({ compra, detalles, tel: telefonoWa });
      setKilosPorProducto({});
      setProductosExtra([]);
      setFotosBorrador([]);
      setProveedorIdSel("");
      setProveedorNombre("");
      setTelefonoWa("");
      setFechaOperacion(hoyISO);
      setMotivoRetroactivo("");
      setRequiereFactura(false);
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleGuardarGasto(e) {
    e.preventDefault();
    try {
      if (gastoProveedor.trim()) {
        await obtenerOCrearProveedor({ nombre: gastoProveedor });
      }

      const { gasto } = await registrarGastoCajaChica({
        usuario: usuarioActual,
        proveedorNombre: gastoProveedor,
        categoria: gastoCategoria,
        conceptoId: conceptoGastoSeleccionadoId || null,
        cuentaContable: gastoCuentaContable,
        renglonesEntrada: gastoRenglones,
        metodoPago: gastoMetodoPago,
        pagadoAlInstante: gastoPagadoAlInstante,
        fechaOperacion: gastoFecha,
        motivoRetroactivo: gastoMotivoRetro,
        requiereFactura: gastoRequiereFactura
      });

      await guardarFotosDeReferencia(gasto.id, "GASTO_CAJA_CHICA", gasto.fecha);

      setGastoProveedor("");
      setConceptoGastoSeleccionadoId("");
      setGastoCuentaContable("");
      setGastoRenglones([
        { id: generarUUID(), concepto: "", cantidad: "1", precio_unitario: "" }
      ]);
      setGastoFecha(hoyISO);
      setGastoMotivoRetro("");
      setGastoRequiereFactura(false);
      setGastoPagadoAlInstante(true);
      setFotosBorrador([]);
      alert(
        `Gasto ${gasto.folio} guardado ($${Number(gasto.monto).toFixed(2)}).`
      );
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleGenerarTraspasoQR(e) {
    e.preventDefault();
    try {
      const { traspasoId, payloadQR } = await crearTraspasoEfectivoQR({
        usuarioOrigen: usuarioActual,
        usuarioDestinoId: traspasoDestinoId,
        monto: Number(traspasoMonto) || 0,
        concepto: traspasoConcepto
      });
      const dataUrl = await QRCode.toDataURL(payloadQR, {
        width: 240,
        margin: 2
      });
      setQrImagenUrl(dataUrl);
      setQrPayloadGenerado(payloadQR);
      setTraspasoMonto("");
      alert(`Traspaso ${traspasoId} generado y descontado de tu caja.`);
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function procesarPayloadQR(rawText) {
    try {
      const mov = await confirmarTraspasoEfectivoQR({
        usuarioReceptor: usuarioActual,
        rawPayload: rawText
      });
      detenerCamaraQR();
      setQrEntradaTexto("");
      alert(
        `Traspaso ${mov.traspaso_id} acreditado (+$${Number(mov.monto).toFixed(
          2
        )}).`
      );
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleConfirmarQRManual(e) {
    e.preventDefault();
    await procesarPayloadQR(qrEntradaTexto);
  }

  async function handleIniciarCamaraQR() {
    if (!navigator.mediaDevices?.getUserMedia) {
      alert(
        "Tu navegador no soporta cámara directa; pega el código del QR abajo."
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" }
      });
      streamRef.current = stream;
      setEscaneandoQR(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      if ("BarcodeDetector" in window) {
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        const interval = setInterval(async () => {
          if (!videoRef.current || !streamRef.current) {
            clearInterval(interval);
            return;
          }
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes.length > 0 && barcodes[0].rawValue) {
              clearInterval(interval);
              await procesarPayloadQR(barcodes[0].rawValue);
            }
          } catch {
            // Ignora frames sin lectura
          }
        }, 450);
      } else {
        alert(
          "Cámara activa. Si no lee automáticamente el QR en este navegador, pega el código del QR en el campo de abajo."
        );
      }
    } catch (err) {
      alert(`No se pudo abrir la cámara: ${err.message}`);
    }
  }

  async function handleMarcarFactura(tipo, id) {
    const folio =
      prompt("Ingresa el folio o número de la factura recibida (opcional):") ?? "";
    await marcarFacturaRecibida(tipo, id, folio);
    await cargarDatos();
  }

  async function handleAprobarRetroactivo(tablaNombre, id) {
    await aprobarMovimientoRetroactivo(tablaNombre, id);
    await cargarDatos();
  }

  async function handleSincronizar(silencioso = false) {
    if (syncEnCursoRef.current) return;
    if (!navigator.onLine) {
      if (!silencioso) {
        setSyncStatus({
          syncing: false,
          msg: "Sin conexión a internet. Tus datos siguen guardados localmente."
        });
      }
      return;
    }

    const usrActual = usuarioActualRef.current || usuarioActual;
    syncEnCursoRef.current = true;
    setSyncStatus((prev) => ({
      syncing: true,
      msg: silencioso ? prev.msg : "Sincronizando con Supabase..."
    }));

    try {
      const res = await sincronizarConSupabase();
      let usuarioRefrescado = usrActual;

      if (db.usuarios) {
        const listaUsuarios = await db.usuarios.toArray();
        const activos = listaUsuarios.filter((u) => u.activo !== false);
        setUsuarios(activos);

        if (usrActual?.id) {
          const actualizado = listaUsuarios.find(
            (u) => u.id === usrActual.id
          );
          if (!actualizado || actualizado.activo === false) {
            handleCerrarSesion();
            setSyncStatus({
              syncing: false,
              msg: "Tu usuario fue desactivado remotamente."
            });
            return;
          }
          usuarioRefrescado = actualizado;
          setUsuarioActual(actualizado);
        }
      }

      const horaSync = new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
      });
      setSyncStatus({
        syncing: false,
        msg: silencioso
          ? `Auto-sync ${horaSync}: ${res.msg || `${res.syncedCount ?? 0} reg.`}`
          : res.msg || `Sincronizados ${res.syncedCount ?? 0} registros.`
      });
      await cargarDatos(usuarioRefrescado);
    } catch (err) {
      if (String(err.message || "").toLowerCase().includes("bloqueado")) {
        localStorage.setItem("acopio_dispositivo_bloqueado", "1");
        handleCerrarSesion();
        setLoginError(err.message);
        return;
      }
      if (silencioso) {
        console.warn("Auto-sync omitido por error de red:", err.message);
        setSyncStatus((prev) => ({ ...prev, syncing: false }));
      } else {
        setSyncStatus({ syncing: false, msg: `Error: ${err.message}` });
      }
    } finally {
      syncEnCursoRef.current = false;
    }
  }

  async function handleFusionarProveedores(e) {
    e.preventDefault();
    if (!provOrigenId || !provDestinoId) {
      alert("Selecciona el proveedor origen y el proveedor destino.");
      return;
    }
    if (
      !confirm(
        "¿Confirmas fusionar este proveedor? Se reasignarán sus compras, abonos y saldos al proveedor destino."
      )
    ) {
      return;
    }
    try {
      const { origen, destino } = await fusionarProveedores({
        proveedorOrigenId: provOrigenId,
        proveedorDestinoId: provDestinoId,
        usuario: usuarioActual
      });
      setProvOrigenId("");
      setProvDestinoId("");
      await cargarDatos();
      alert(`Proveedor "${origen.nombre}" fusionado en "${destino.nombre}".`);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleEjecutarPurgaLocal(e) {
    e.preventDefault();
    if (!fechaCortePurga) {
      alert("Selecciona una fecha de corte.");
      return;
    }
    if (
      !confirm(
        `¿Purgar de este dispositivo los registros ya sincronizados anteriores al ${fechaCortePurga}?`
      )
    ) {
      return;
    }
    try {
      const res = await purgarRegistrosSincronizadosAntesDe(fechaCortePurga);
      const msg = `Purga completada: ${res.borradosCompras} compras, ${res.borradosGastos} gastos, ${res.borradosFlujo} mov. caja y ${res.borradosFotos} adjuntos.`;
      setResumenPurga(msg);
      await cargarDatos();
      alert(msg);
    } catch (err) {
      alert(err.message);
    }
  }

  if (modoAdminWeb) {
    return <AdminPanel onVolverApp={() => setModoAdminWeb(false)} />;
  }

  if (!usuarioActual) {
    return (
      <div className="max-w-md w-full mx-auto min-h-screen bg-slate-100 flex flex-col justify-center p-4 font-sans">
        <form
          onSubmit={handleIniciarSesion}
          className="bg-white w-full rounded-2xl shadow-lg border border-slate-200 p-6 space-y-4"
        >
          <div className="text-center space-y-1">
            <h1 className="text-xl font-extrabold text-emerald-800">
              Acopio de Aguacate
            </h1>
            <p className="text-xs text-slate-500">
              Inicia sesión con tu usuario y clave PIN para acceder a tus datos.
            </p>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600">
              Responsable
            </label>
            <select
              value={loginUsuarioId}
              onChange={(e) => setLoginUsuarioId(e.target.value)}
              className="w-full mt-1 p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold"
            >
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600">
              Clave de acceso (PIN)
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              placeholder="••••"
              value={loginPin}
              onChange={(e) => setLoginPin(e.target.value)}
              className="w-full mt-1 p-2.5 text-center tracking-widest text-lg font-bold border border-slate-300 rounded-xl"
            />
          </div>

          {loginError && (
            <p className="text-xs text-red-600 font-semibold text-center">
              {loginError}
            </p>
          )}

          <button
            type="submit"
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-sm shadow"
          >
            Entrar
          </button>

          <button
            type="button"
            onClick={() => setModoAdminWeb(true)}
            className="w-full text-xs text-slate-500 hover:text-slate-800 font-semibold pt-1"
          >
            Abrir Consola Web de Administración (D0)
            <div className="text-[11px] text-center text-slate-400">
              ID de este equipo:{" "}
              <span className="font-mono font-bold text-slate-600">
                {obtenerIdDispositivo()}
              </span>
            </div>
          </button>
        </form>
      </div>
    );
  }

  const provsFiltradosCombo = proveedores.filter((p) =>
    String(p.nombre || "")
      .toLowerCase()
      .includes(proveedorNombre.trim().toLowerCase())
  );

  const existeNombreExacto = proveedores.some(
    (p) =>
      String(p.nombre || "").trim().toLowerCase() ===
      proveedorNombre.trim().toLowerCase()
  );

  const provsFiltradosTab = proveedores.filter((p) =>
    String(p.nombre || "")
      .toLowerCase()
      .includes(busquedaProv.trim().toLowerCase())
  );

  const proveedorSeleccionadoObj = proveedores.find(
    (p) => p.id === proveedorIdSel
  );

  const puedeRevisarRetroactivos =
    usuarioActual?.rol === "admin" || usuarioActual?.rol === "supervisor";

  
		
		const comprasVisibles = historialCompras.filter((c) => {
				if (
						filtroUsuarioHistorial !== "TODOS" &&
						c.usuario_id !== filtroUsuarioHistorial
				) {
						return false;
				}
				if (soloPendientesFactura && !esFacturaPendienteActiva(c)) {
						return false;
				}
				return true;
		});

		const gastosVisibles = historialGastos.filter((g) => {
				if (
						filtroUsuarioHistorial !== "TODOS" &&
						g.usuario_id !== filtroUsuarioHistorial
				) {
						return false;
				}
				if (soloPendientesFactura && !esFacturaPendienteActiva(g)) {
						return false;
				}
				return true;
		});
		
		const totalPaginasCompras = Math.max(
				1,
				Math.ceil(comprasVisibles.length / TAMANO_PAGINA_HISTORIAL)
		);
		const paginaComprasSegura = Math.min(paginaCompras, totalPaginasCompras);
		const comprasPaginadas = comprasVisibles.slice(
				(paginaComprasSegura - 1) * TAMANO_PAGINA_HISTORIAL,
				paginaComprasSegura * TAMANO_PAGINA_HISTORIAL
		);

		const totalPaginasGastos = Math.max(
				1,
				Math.ceil(gastosVisibles.length / TAMANO_PAGINA_HISTORIAL)
		);
		const paginaGastosSegura = Math.min(paginaGastos, totalPaginasGastos);
		const gastosPaginados = gastosVisibles.slice(
				(paginaGastosSegura - 1) * TAMANO_PAGINA_HISTORIAL,
				paginaGastosSegura * TAMANO_PAGINA_HISTORIAL
		);

  const esCompraRetroactiva = Boolean(fechaOperacion && fechaOperacion < hoyISO);
  const esGastoRetroactivo = Boolean(gastoFecha && gastoFecha < hoyISO);

  return (
    <div
      className={`${
        tab === "historial" ? "max-w-md md:max-w-4xl" : "max-w-md"
      } w-full mx-auto min-h-screen bg-slate-100 flex flex-col font-sans pb-16 transition-all`}
    >
      <header className="bg-emerald-700 text-white p-4 sticky top-0 z-10 shadow">
        <div className="flex justify-between items-center gap-2">
          <h1 className="text-lg font-bold">Acopio de Aguacate</h1>
          <div className="flex items-center gap-1.5">
            {usuarioActual?.rol === "admin" && (
              <button
                type="button"
                onClick={() => setModoAdminWeb(true)}
                className="text-xs bg-slate-900 hover:bg-slate-800 text-white px-2.5 py-1.5 rounded-full border border-slate-600 font-semibold"
              >
                Admin D0
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSincronizar(false)}
              disabled={syncStatus.syncing}
              className="text-xs bg-emerald-800 hover:bg-emerald-900 px-3 py-1.5 rounded-full border border-emerald-500 font-semibold"
            >
              {syncStatus.syncing ? "Subiendo..." : "Sync"}
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between mt-2 pt-2 border-t border-emerald-600/50 text-xs">
          <div>
            <span className="text-emerald-100">Responsable: </span>
            <span className="font-bold">
              {usuarioActual.nombre} ({usuarioActual.rol})
            </span>
            <span className="ml-2 bg-emerald-800 px-2 py-0.5 rounded-full text-[11px]">
              Caja: ${Number(resumenEfectivo.disponible || 0).toFixed(2)}
            </span>
          </div>
          <button
            type="button"
            onClick={handleCerrarSesion}
            className="text-[11px] bg-emerald-900/70 hover:bg-emerald-900 px-2.5 py-1 rounded-lg border border-emerald-500 font-semibold"
          >
            Bloquear
          </button>
        </div>

        {syncStatus.msg && (
          <p className="text-xs text-emerald-100 mt-1">{syncStatus.msg}</p>
        )}
        {mensajeAviso && (
          <p className="text-xs bg-emerald-950/60 text-emerald-100 px-2.5 py-1 rounded-lg mt-1.5 font-semibold">
            {mensajeAviso}
          </p>
        )}
      </header>

      <div className="flex bg-white border-b border-slate-200 text-[11px] sm:text-xs overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab("nueva")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "nueva"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          + Compra
        </button>
        <button
          type="button"
          onClick={() => setTab("gasto")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "gasto"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          + Caja
        </button>
        <button
          type="button"
          onClick={() => setTab("caja")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "caja"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          QR / Cierre
        </button>
        <button
          type="button"
          onClick={() => setTab("proveedores")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "proveedores"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Proveedores
        </button>
        <button
          type="button"
          onClick={() => setTab("historial")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "historial"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Historial
        </button>
        <button
          type="button"
          onClick={() => setTab("reportes")}
          className={`flex-1 py-3 px-2 font-semibold border-b-2 whitespace-nowrap ${
            tab === "reportes"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Reportes
        </button>
      </div>

      {tab === "nueva" && (
        <form onSubmit={handleGuardarCompra} className="p-4 space-y-4">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <div className="relative">
              <label className="text-xs font-semibold text-slate-600">
                Proveedor (buscar o crear)
              </label>
              <input
                type="text"
                placeholder="Escribe para buscar o crear proveedor..."
                value={proveedorNombre}
                onFocus={() => setMostrarListaProv(true)}
                onChange={(e) => {
                  const texto = e.target.value;
                  setProveedorNombre(texto);
                  setProveedorIdSel("");
                  setTelefonoWa("");
                  setMostrarListaProv(true);
                }}
                className="w-full mt-1 p-2 text-base border border-slate-300 rounded-lg"
              />

              {proveedorSeleccionadoObj &&
                Number(proveedorSeleccionadoObj.saldo_a_favor || 0) > 0 && (
                  <div className="mt-1.5 text-xs bg-blue-50 text-blue-800 border border-blue-200 px-2.5 py-1 rounded-lg font-semibold">
                    Saldo a favor disponible: $
                    {Number(proveedorSeleccionadoObj.saldo_a_favor).toFixed(2)}
                  </div>
                )}

              {mostrarListaProv && (
                <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-xl shadow-lg max-h-48 overflow-y-auto z-20">
                  {provsFiltradosCombo.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => seleccionarProveedor(p)}
                      className="w-full text-left px-3 py-2 text-sm hover:bg-emerald-50 border-b border-slate-100 flex justify-between items-center"
                    >
                      <span className="font-semibold text-slate-800">
                        {p.nombre}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {Number(p.saldo_a_favor || 0) > 0
                          ? `Favor: $${Number(p.saldo_a_favor).toFixed(2)}`
                          : p.telefono_wa || ""}
                      </span>
                    </button>
                  ))}

                  {proveedorNombre.trim() && !existeNombreExacto && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCrearProveedorRapido(proveedorNombre, telefonoWa)
                      }
                      className="w-full text-left px-3 py-2 text-sm bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold"
                    >
                      + Crear y guardar "{proveedorNombre.trim()}"
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setMostrarListaProv(false)}
                    className="w-full text-center py-1.5 text-[11px] text-slate-400 bg-slate-50"
                  >
                    Cerrar lista
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha de operación
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  value={fechaOperacion}
                  onChange={(e) => setFechaOperacion(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg bg-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  WhatsApp (opcional)
                </label>
                <input
                  type="tel"
                  placeholder="3312345678"
                  value={telefonoWa}
                  onChange={(e) => setTelefonoWa(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {esCompraRetroactiva && (
              <div className="bg-amber-50 border border-amber-300 p-2.5 rounded-lg">
                <label className="text-xs font-bold text-amber-900">
                  Motivo de fecha retroactiva (obligatorio)
                </label>
                <input
                  type="text"
                  placeholder="Ej. Se capturó hoy una compra de ayer sin señal"
                  value={motivoRetroactivo}
                  onChange={(e) => setMotivoRetroactivo(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-white border border-amber-400 rounded-lg"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Condición
                </label>
                <select
                  value={condicion}
                  onChange={(e) => setCondicion(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold"
                >
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Crédito</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Método de Pago
                </label>
                <select
                  value={metodoPago}
                  onChange={(e) => setMetodoPago(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 text-sm font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={requiereFactura}
                onChange={(e) => setRequiereFactura(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              <span>Requiere factura (pendiente de recibir)</span>
            </label>
          </div>

          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
            <div className="flex justify-between items-center">
              <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                Productos / Calibres
              </h2>
              <button
                type="button"
                onClick={agregarRenglonExtra}
                className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-300 px-2.5 py-1 rounded-lg font-bold"
              >
                + Otro producto
              </button>
            </div>

            {productos.map((prod) => {
              const kg = Number(kilosPorProducto[prod.id]) || 0;
              const precio = Number(preciosPorProducto[prod.id]) || 0;
              return (
                <div
                  key={prod.id}
                  className="p-2 border border-slate-100 rounded-lg bg-slate-50/50 space-y-1"
                >
                  <div className="flex justify-between items-center text-sm font-semibold text-slate-800">
                    <span>{prod.nombre}</span>
                    <span className="text-emerald-700 font-bold">
                      ${(kg * precio).toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500">
                        Precio/kg ($)
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        value={preciosPorProducto[prod.id] ?? ""}
                        onChange={(e) =>
                          handlePrecioChange(prod.id, e.target.value)
                        }
                        className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-700">
                        Kilos
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        placeholder="0.0"
                        value={kilosPorProducto[prod.id] ?? ""}
                        onChange={(e) =>
                          setKilosPorProducto((prev) => ({
                            ...prev,
                            [prod.id]: e.target.value
                          }))
                        }
                        className="w-full p-1.5 text-base bg-white border-2 border-emerald-500/60 rounded text-right font-bold text-emerald-900"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {productosExtra.map((item) => {
              const subtotalExtra =
                (Number(item.kilos) || 0) * (Number(item.precio_kilo) || 0);
              return (
                <div
                  key={item.id}
                  className="p-2.5 border border-emerald-200 rounded-lg bg-emerald-50/40 space-y-2"
                >
                  <div className="flex justify-between items-center gap-2">
                    <input
                      type="text"
                      placeholder="Nombre del producto extra"
                      value={item.nombre}
                      onChange={(e) =>
                        actualizarRenglonExtra(item.id, "nombre", e.target.value)
                      }
                      className="flex-1 p-1.5 text-sm bg-white border border-slate-300 rounded font-semibold"
                    />
                    <span className="text-xs font-extrabold text-emerald-800 whitespace-nowrap">
                      ${subtotalExtra.toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={() => eliminarRenglonExtra(item.id)}
                      className="text-xs text-red-600 font-bold px-2 py-1"
                    >
                      Quitar
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500">
                        Precio/kg ($)
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        placeholder="0.00"
                        value={item.precio_kilo}
                        onChange={(e) =>
                          actualizarRenglonExtra(
                            item.id,
                            "precio_kilo",
                            e.target.value
                          )
                        }
                        className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-700">
                        Kilos
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        placeholder="0.0"
                        value={item.kilos}
                        onChange={(e) =>
                          actualizarRenglonExtra(
                            item.id,
                            "kilos",
                            e.target.value
                          )
                        }
                        className="w-full p-1.5 text-sm bg-white border border-emerald-400 rounded text-right font-bold"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {renderBloqueAdjuntos()}

          <div className="sticky bottom-0 bg-white p-3 border-t border-slate-200 shadow-lg rounded-xl flex items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-500 font-semibold">Total</div>
              <div className="text-xl font-extrabold text-emerald-800">
                ${calcularTotalNota().toFixed(2)}
              </div>
            </div>
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-6 rounded-xl text-base shadow"
            >
              Guardar Nota
            </button>
          </div>
        </form>
      )}

      {tab === "gasto" && (
        <form onSubmit={handleGuardarGasto} className="p-4 space-y-3">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <h2 className="text-xs font-bold text-slate-500 uppercase">
              Gasto de Caja Chica (Multi-producto y Cuenta Contable)
            </h2>

            <div className="space-y-2 border border-slate-200 rounded-lg p-2.5 bg-slate-50">
              <label className="block text-xs font-bold text-slate-700">
                Concepto del catálogo (autocompleta categoría y cuenta contable)
              </label>
              <select
                value={conceptoGastoSeleccionadoId}
                onChange={(e) =>
                  handleSeleccionConceptoCatalogo(e.target.value)
                }
                className="w-full border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white font-semibold"
              >
                <option value="">
                  -- Seleccionar concepto del catálogo (opcional) --
                </option>
                {conceptosGasto.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} ({c.categoria})
                    {c.cuenta_contable ? ` [Cta: ${c.cuenta_contable}]` : ""}
                  </option>
                ))}
              </select>

              {gastoCuentaContable && (
                <div className="text-[11px] font-bold text-emerald-800">
                  Cuenta contable asignada: {gastoCuentaContable}
                </div>
              )}

              <details className="pt-1">
                <summary className="text-xs font-semibold text-emerald-700 cursor-pointer">
                  + Agregar nuevo concepto y cuenta contable
                </summary>
                <div className="mt-2 space-y-2">
                  <input
                    type="text"
                    placeholder="Nombre del concepto (ej. Caseta autopista)"
                    value={nuevoConceptoNombre}
                    onChange={(e) => setNuevoConceptoNombre(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      placeholder="Categoría (ej. TRANSPORTE)"
                      value={nuevoConceptoCategoria}
                      onChange={(e) =>
                        setNuevoConceptoCategoria(e.target.value)
                      }
                      className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Cuenta contable (ej. 6105-03)"
                      value={nuevoConceptoCuenta}
                      onChange={(e) => setNuevoConceptoCuenta(e.target.value)}
                      className="border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleGuardarConceptoCatalogo}
                    className="w-full py-1.5 rounded bg-emerald-600 text-white text-xs font-bold"
                  >
                    Guardar en catálogo
                  </button>
                </div>
              </details>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  value={gastoFecha}
                  onChange={(e) => setGastoFecha(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Categoría
                </label>
                <input
                  type="text"
                  list="categorias-gasto-sugeridas"
                  value={gastoCategoria}
                  onChange={(e) => setGastoCategoria(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                />
                <datalist id="categorias-gasto-sugeridas">
                  <option value="COMBUSTIBLE" />
                  <option value="COMIDAS" />
                  <option value="REFACCIONES" />
                  <option value="MANIOBRAS" />
                  <option value="TRANSPORTE" />
                  <option value="INSUMOS" />
                  <option value="VIATICOS" />
                  <option value="OPERACION" />
                  <option value="OTROS" />
                </datalist>
              </div>
            </div>

            {esGastoRetroactivo && (
              <div className="bg-amber-50 border border-amber-300 p-2.5 rounded-lg">
                <label className="text-xs font-bold text-amber-900">
                  Motivo de fecha retroactiva (obligatorio)
                </label>
                <input
                  type="text"
                  placeholder="Motivo del gasto en fecha pasada"
                  value={gastoMotivoRetro}
                  onChange={(e) => setGastoMotivoRetro(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-white border border-amber-400 rounded-lg"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Proveedor / Establecimiento
                </label>
                <input
                  type="text"
                  list="lista-proveedores-gasto"
                  placeholder="Opcional"
                  value={gastoProveedor}
                  onChange={(e) => setGastoProveedor(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
                <datalist id="lista-proveedores-gasto">
                  {proveedores.map((p) => (
                    <option key={p.id} value={p.nombre} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Método de Pago
                </label>
                <select
                  value={gastoMetodoPago}
                  onChange={(e) => setGastoMetodoPago(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-slate-600">
                  Conceptos / Artículos del documento
                </span>
                <button
                  type="button"
                  onClick={agregarRenglonGasto}
                  className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-300 px-2.5 py-1 rounded-lg font-bold"
                >
                  + Agregar concepto
                </button>
              </div>

              {gastoRenglones.map((r, idx) => {
                const sub =
                  (Number(r.cantidad) || 0) * (Number(r.precio_unitario) || 0);
                return (
                  <div
                    key={r.id}
                    className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                  >
                    <div className="flex justify-between items-center gap-2">
                      <input
                        type="text"
                        placeholder={`Concepto ${idx + 1} (ej. Diesel, Tacos, Llanta)`}
                        value={r.concepto}
                        onChange={(e) =>
                          actualizarRenglonGasto(r.id, "concepto", e.target.value)
                        }
                        className="flex-1 p-1.5 text-sm bg-white border border-slate-300 rounded-lg"
                      />
                      {gastoRenglones.length > 1 && (
                        <button
                          type="button"
                          onClick={() => eliminarRenglonGasto(r.id)}
                          className="text-xs text-red-600 font-bold px-1.5"
                        >
                          X
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 items-end">
                      <div>
                        <span className="text-[10px] text-slate-500">
                          Cantidad
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          value={r.cantidad}
                          onChange={(e) =>
                            actualizarRenglonGasto(
                              r.id,
                              "cantidad",
                              e.target.value
                            )
                          }
                          className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                        />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-500">
                          Precio ($)
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          placeholder="0.00"
                          value={r.precio_unitario}
                          onChange={(e) =>
                            actualizarRenglonGasto(
                              r.id,
                              "precio_unitario",
                              e.target.value
                            )
                          }
                          className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                        />
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] text-slate-500 block">
                          Subtotal
                        </span>
                        <span className="text-sm font-bold text-emerald-800">
                          ${sub.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="flex justify-between items-center pt-1 px-1">
                <span className="text-xs font-bold text-slate-600">
                  Total del Gasto:
                </span>
                <span className="text-base font-extrabold text-emerald-800">
                  ${calcularTotalGasto().toFixed(2)}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={gastoPagadoAlInstante}
                  onChange={(e) => setGastoPagadoAlInstante(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>
                  Pagado al instante (desmarcar si queda pendiente/abonos)
                </span>
              </label>

              <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={gastoRequiereFactura}
                  onChange={(e) => setGastoRequiereFactura(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600"
                />
                <span>Requiere factura (pendiente de recibir)</span>
              </label>
            </div>
          </div>

          {renderBloqueAdjuntos()}

          <button
            type="submit"
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-sm shadow"
          >
            Guardar Gasto (${calcularTotalGasto().toFixed(2)})
          </button>
        </form>
      )}

      {tab === "caja" && (
        <div className="p-4 space-y-4">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2 text-xs">
            <h2 className="font-bold text-slate-600 uppercase">
              Corte de Caja — {usuarioActual.nombre}
            </h2>

            <div className="flex justify-between">
              <span className="text-slate-600">Entradas / Fondos:</span>
              <span className="font-bold">
                +${Number(resumenEfectivo.entradas || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Traspasos recibidos (+):</span>
              <span className="font-bold text-emerald-700">
                +${Number(resumenEfectivo.traspasosRecibidos || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Traspasos enviados (−):</span>
              <span className="font-bold text-amber-700">
                -${Number(resumenEfectivo.traspasosEnviados || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Compras efectivo (−):</span>
              <span className="font-bold text-red-700">
                -$
                {Number(resumenEfectivo.salidasComprasEfectivo || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Caja chica efectivo (−):</span>
              <span className="font-bold text-red-700">
                -${Number(resumenEfectivo.salidasGastosEfectivo || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Abonos en efectivo (−):</span>
              <span className="font-bold text-red-700">
                -${Number(resumenEfectivo.salidasAbonosEfectivo || 0).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">
                Anticipos / excedentes (−):
              </span>
              <span className="font-bold text-red-700">
                -$
                {Number(
                  resumenEfectivo.salidasAnticiposExcedentes || 0
                ).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between pt-2 border-t border-slate-200 text-sm">
              <span className="font-bold text-slate-800">
                Efectivo disponible:
              </span>
              <span className="font-extrabold text-emerald-800">
                ${Number(resumenEfectivo.disponible || 0).toFixed(2)}
              </span>
            </div>
          </div>

          <form
            onSubmit={handleRegistrarRetiroPDV}
            className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-slate-600 uppercase">
              Registrar Salida de Efectivo desde PDV
            </h2>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Monto ($)
                </label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="0.00"
                  value={pdvMonto}
                  onChange={(e) => setPdvMonto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  value={pdvFecha}
                  onChange={(e) => setPdvFecha(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">
                Referencia / Folio / Sesión PDV
              </label>
              <input
                type="text"
                placeholder="Ej. PDV-SAL-014 o Sesión #8"
                value={pdvReferencia}
                onChange={(e) => setPdvReferencia(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">
                Motivo / Observación
              </label>
              <input
                type="text"
                placeholder="Ej. Efectivo retirado del PDV para compra de aguacate"
                value={pdvMotivo}
                onChange={(e) => setPdvMotivo(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-sm shadow"
            >
              + Ingresar Efectivo desde PDV
            </button>
          </form>

          {usuarioActual?.rol === "admin" && (
            <form
              onSubmit={handleRegistrarRecepcionCajaGeneral}
              className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5"
            >
              <h2 className="text-xs font-bold text-slate-600 uppercase">
                Recibir de Caja General del Negocio (Admin)
              </h2>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-semibold text-slate-600">
                    Monto ($)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    placeholder="0.00"
                    value={cajaGenMonto}
                    onChange={(e) => setCajaGenMonto(e.target.value)}
                    className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">
                    Fecha
                  </label>
                  <input
                    type="date"
                    max={hoyISO}
                    value={cajaGenFecha}
                    onChange={(e) => setCajaGenFecha(e.target.value)}
                    className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Referencia / Recibo Caja General
                </label>
                <input
                  type="text"
                  placeholder="Ej. CG-2026-102"
                  value={cajaGenReferencia}
                  onChange={(e) => setCajaGenReferencia(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Motivo / Destino de reparto
                </label>
                <input
                  type="text"
                  placeholder="Ej. Fondeo para reparto a compradores por QR"
                  value={cajaGenMotivo}
                  onChange={(e) => setCajaGenMotivo(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 rounded-xl text-sm shadow"
              >
                + Recibir de Caja General
              </button>
            </form>
          )}

          <form
            onSubmit={handleGenerarTraspasoQR}
            className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-slate-600 uppercase">
              1. Generar QR de Traspaso (Quien entrega)
            </h2>
            <div>
              <label className="text-xs font-semibold text-slate-600">
                Recibe el efectivo
              </label>
              <select
                value={traspasoDestinoId}
                onChange={(e) => setTraspasoDestinoId(e.target.value)}
                className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
              >
                {usuarios
                  .filter((u) => u.id !== usuarioActual.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre}
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Monto ($)
                </label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="0.00"
                  value={traspasoMonto}
                  onChange={(e) => setTraspasoMonto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Concepto
                </label>
                <input
                  type="text"
                  value={traspasoConcepto}
                  onChange={(e) => setTraspasoConcepto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-sm shadow"
            >
              Generar Código QR
            </button>

            {qrImagenUrl && (
              <div className="pt-2 border-t border-slate-100 flex flex-col items-center space-y-2">
                <img
                  src={qrImagenUrl}
                  alt="QR de traspaso"
                  className="w-48 h-48 border border-slate-200 rounded-xl"
                />
                <p className="text-[11px] text-slate-500 text-center">
                  Muestra este QR al receptor para que registre el ingreso
                  exacto.
                </p>
                <textarea
                  readOnly
                  rows={2}
                  value={qrPayloadGenerado}
                  onFocus={(e) => e.target.select()}
                  className="w-full text-[10px] p-1.5 bg-slate-50 border border-slate-200 rounded"
                />
              </div>
            )}
          </form>

          <form
            onSubmit={handleConfirmarQRManual}
            className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-slate-600 uppercase">
              2. Recibir Traspaso por QR (Quien recibe)
            </h2>

            {!escaneandoQR ? (
              <button
                type="button"
                onClick={handleIniciarCamaraQR}
                className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 rounded-xl text-xs"
              >
                Abrir Cámara para Escanear QR
              </button>
            ) : (
              <div className="space-y-2">
                <video
                  ref={videoRef}
                  className="w-full rounded-xl border border-slate-300 bg-black"
                />
                <button
                  type="button"
                  onClick={detenerCamaraQR}
                  className="w-full bg-red-600 text-white font-bold py-2 rounded-xl text-xs"
                >
                  Detener Cámara
                </button>
              </div>
            )}

            <textarea
              rows={2}
              placeholder="O pega aquí el código JSON del QR si lo transfieres por texto..."
              value={qrEntradaTexto}
              onChange={(e) => setQrEntradaTexto(e.target.value)}
              className="w-full text-xs p-2 border border-slate-300 rounded-lg"
            />

            <button
              type="submit"
              className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2.5 rounded-xl text-xs shadow"
            >
              Confirmar Recepción de Traspaso
            </button>
          </form>

          <div className="space-y-2">
            <h3 className="text-xs font-bold text-slate-500 uppercase">
              Movimientos de Caja ({movimientosCaja.length})
            </h3>
            {movimientosCaja.map((m) => {
              const esSuma =
                m.tipo === "TRASPASO_RECIBIDO" ||
                m.tipo === "FONDO_INICIAL" ||
                m.tipo === "VENTA_EFECTIVO" ||
                m.tipo === "DEVOLUCION_EXCEDENTE_EFECTIVO" ||
                m.tipo === "ABONO_EFECTIVO" ||
                m.tipo === "RETIRO_PDV" ||
                m.tipo === "RECEPCION_CAJA_GENERAL";
              return (
                <div
                  key={m.id}
                  className="bg-white p-2.5 rounded-xl border border-slate-200 flex justify-between items-center text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-800">{m.concepto}</div>
                    <div className="text-[11px] text-slate-500">
                      {m.fecha} • {m.tipo}
                      {m.referencia_externa
                        ? ` • Ref: ${m.referencia_externa}`
                        : ""}
                      {m.traspaso_id ? ` • ${m.traspaso_id}` : ""}
                    </div>
                    {m.motivo && m.motivo !== m.concepto && (
                      <div className="text-[11px] text-slate-600">
                        {m.motivo}
                      </div>
                    )}
                  </div>
                  <div
                    className={`font-extrabold ${
                      esSuma ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {esSuma ? "+" : "-"}${Number(m.monto || 0).toFixed(2)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === "proveedores" && (
        <div className="p-4 space-y-4">
          <form
            onSubmit={handleAltaProveedorTab}
            className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-slate-500 uppercase">
              Nuevo Proveedor
            </h2>
            <input
              type="text"
              placeholder="Nombre del proveedor o huerta"
              value={nuevoProvNombre}
              onChange={(e) => setNuevoProvNombre(e.target.value)}
              className="w-full p-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="tel"
              placeholder="WhatsApp (opcional)"
              value={nuevoProvTel}
              onChange={(e) => setNuevoProvTel(e.target.value)}
              className="w-full p-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-sm shadow"
            >
              + Guardar Proveedor
            </button>
          </form>

          <form
            onSubmit={handleRegistrarMovProveedor}
            className="bg-white p-3 rounded-xl shadow-sm border border-blue-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-blue-800 uppercase">
              Registrar Anticipo o Excedente a Favor
            </h2>

            <div>
              <label className="text-xs font-semibold text-slate-600">
                Proveedor
              </label>
              <select
                required
                value={provSaldoId}
                onChange={(e) => setProvSaldoId(e.target.value)}
                className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
              >
                <option value="">-- Seleccionar proveedor --</option>
                {proveedores
                  .filter((p) => p.id !== "PROV-GENERICO")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre} (Favor: $
                      {Number(p.saldo_a_favor || 0).toFixed(2)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Tipo
                </label>
                <select
                  value={tipoMovProv}
                  onChange={(e) => setTipoMovProv(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="ANTICIPO">Anticipo entregado</option>
                  <option value="EXCEDENTE_PAGO">Excedente de pago</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Monto ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="0.00"
                  value={montoMovProv}
                  onChange={(e) => setMontoMovProv(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  value={fechaMovProv}
                  onChange={(e) => setFechaMovProv(e.target.value)}
                  className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Método
                </label>
                <select
                  value={metodoMovProv}
                  onChange={(e) => setMetodoMovProv(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
            </div>

            <input
              type="text"
              placeholder="Nota o referencia (opcional)"
              value={notasMovProv}
              onChange={(e) => setNotasMovProv(e.target.value)}
              className="w-full p-2 text-xs border border-slate-300 rounded-lg"
            />

            <button
              type="submit"
              className="w-full bg-blue-700 hover:bg-blue-800 text-white font-bold py-2.5 rounded-xl text-xs shadow"
            >
              Guardar Saldo a Favor
            </button>
          </form>

          <form
            onSubmit={handleRegistrarDevolucionProveedor}
            className="bg-white p-3 rounded-xl shadow-sm border border-emerald-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-emerald-800 uppercase">
              Registrar Devolución de Saldo a Favor (Recibida)
            </h2>
            <p className="text-[11px] text-slate-500">
              Si el proveedor devuelve en efectivo, se acredita a tu caja. Si
              devuelve de más, la diferencia queda en &quot;Por reembolsar&quot;.
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-600">
                Proveedor con saldo a favor
              </label>
              <select
                required
                value={devProvId}
                onChange={(e) => {
                  const id = e.target.value;
                  setDevProvId(id);
                  const prov = proveedores.find((p) => p.id === id);
                  if (prov && Number(prov.saldo_a_favor || 0) > 0) {
                    setDevMonto(String(Number(prov.saldo_a_favor)));
                  } else {
                    setDevMonto("");
                  }
                }}
                className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
              >
                <option value="">-- Seleccionar proveedor --</option>
                {proveedores
                  .filter(
                    (p) =>
                      p.id !== "PROV-GENERICO" &&
                      Number(p.saldo_a_favor || 0) > 0
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre} (A favor: $
                      {Number(p.saldo_a_favor || 0).toFixed(2)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Monto recibido ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="0.00"
                  value={devMonto}
                  onChange={(e) => setDevMonto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  required
                  value={devFecha}
                  onChange={(e) => setDevFecha(e.target.value)}
                  className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Medio de devolución
                </label>
                <select
                  value={devMetodo}
                  onChange={(e) => setDevMetodo(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="EFECTIVO">Efectivo (entra a caja)</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Ref. / Folio origen
                </label>
                <input
                  type="text"
                  placeholder="Ej. GCH-0001 o SPEI"
                  value={devReferencia}
                  onChange={(e) => setDevReferencia(e.target.value)}
                  className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <input
              type="text"
              required
              placeholder="Motivo / explicación (ej. Proveedor devolvió excedente en efectivo)"
              value={devMotivo}
              onChange={(e) => setDevMotivo(e.target.value)}
              className="w-full p-2 text-xs border border-slate-300 rounded-lg"
            />

            <button
              type="submit"
              className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-bold py-2.5 rounded-xl text-xs shadow"
            >
              Registrar Devolución Recibida
            </button>
          </form>

          <form
            onSubmit={handleReembolsarSobranteProveedor}
            className="bg-white p-3 rounded-xl shadow-sm border border-rose-200 space-y-2.5"
          >
            <h2 className="text-xs font-bold text-rose-800 uppercase">
              Reembolsar Sobrante al Proveedor
            </h2>
            <p className="text-[11px] text-slate-500">
              Usa esta opción cuando un proveedor devolvió dinero de más y
              necesitas regresarle la diferencia.
            </p>

            <div>
              <label className="text-xs font-semibold text-slate-600">
                Proveedor con saldo por reembolsar
              </label>
              <select
                required
                value={reembProvId}
                onChange={(e) => {
                  const id = e.target.value;
                  setReembProvId(id);
                  const prov = proveedores.find((p) => p.id === id);
                  if (prov && Number(prov.saldo_por_reembolsar || 0) > 0) {
                    setReembMonto(String(Number(prov.saldo_por_reembolsar)));
                  } else {
                    setReembMonto("");
                  }
                }}
                className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
              >
                <option value="">-- Seleccionar proveedor --</option>
                {proveedores
                  .filter(
                    (p) =>
                      p.id !== "PROV-GENERICO" &&
                      Number(p.saldo_por_reembolsar || 0) > 0
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre} (Por reembolsar: $
                      {Number(p.saldo_por_reembolsar || 0).toFixed(2)})
                    </option>
                  ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Monto a reembolsar ($)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  placeholder="0.00"
                  value={reembMonto}
                  onChange={(e) => setReembMonto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  required
                  value={reembFecha}
                  onChange={(e) => setReembFecha(e.target.value)}
                  className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Método de reembolso
                </label>
                <select
                  value={reembMetodo}
                  onChange={(e) => setReembMetodo(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="TRANSFERENCIA">Transferencia</option>
                  <option value="EFECTIVO">Efectivo (sale de caja)</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Ref. / Folio sobrante
                </label>
                <input
                  type="text"
                  placeholder="Ej. SPEI o ID movimiento"
                  value={reembReferencia}
                  onChange={(e) => setReembReferencia(e.target.value)}
                  className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <input
              type="text"
              required
              placeholder="Motivo / explicación del reembolso"
              value={reembMotivo}
              onChange={(e) => setReembMotivo(e.target.value)}
              className="w-full p-2 text-xs border border-slate-300 rounded-lg"
            />

            <button
              type="submit"
              className="w-full bg-rose-700 hover:bg-rose-800 text-white font-bold py-2.5 rounded-xl text-xs shadow"
            >
              Confirmar Reembolso al Proveedor
            </button>
          </form>

          <div className="space-y-2">
            <input
              type="text"
              placeholder="Buscar proveedor en el catálogo..."
              value={busquedaProv}
              onChange={(e) => setBusquedaProv(e.target.value)}
              className="w-full p-2 text-sm bg-white border border-slate-300 rounded-xl"
            />

            {usuarioActual?.rol === "admin" && (
              <div className="space-y-4 pt-2 border-t border-slate-300">
                <form
                  onSubmit={handleFusionarProveedores}
                  className="bg-white p-3 rounded-xl shadow-sm border border-amber-300 space-y-2.5"
                >
                  <h2 className="text-xs font-bold text-amber-900 uppercase">
                    Admin: Fusionar Proveedores Duplicados
                  </h2>

                  <div>
                    <label className="text-xs font-semibold text-slate-600">
                      Proveedor origen (se desactivará y moverá sus datos)
                    </label>
                    <select
                      value={provOrigenId}
                      onChange={(e) => setProvOrigenId(e.target.value)}
                      className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                    >
                      <option value="">-- Seleccionar origen --</option>
                      {proveedores
                        .filter((p) => p.id !== "PROV-GENERICO")
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nombre}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-600">
                      Proveedor destino (canónico)
                    </label>
                    <select
                      value={provDestinoId}
                      onChange={(e) => setProvDestinoId(e.target.value)}
                      className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                    >
                      <option value="">-- Seleccionar destino --</option>
                      {proveedores
                        .filter((p) => p.id !== provOrigenId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.nombre}
                          </option>
                        ))}
                    </select>
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold py-2.5 rounded-xl text-xs shadow"
                  >
                    Fusionar Proveedores
                  </button>
                </form>

                <form
                  onSubmit={handleEjecutarPurgaLocal}
                  className="bg-white p-3 rounded-xl shadow-sm border border-slate-300 space-y-2.5"
                >
                  <h2 className="text-xs font-bold text-slate-700 uppercase">
                    Admin: Limpieza de Registros Sincronizados
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Elimina de este dispositivo solo registros cerrados y ya
                    sincronizados (synced = true) anteriores a la fecha de
                    corte.
                  </p>

                  <div>
                    <label className="text-xs font-semibold text-slate-600">
                      Borrar sincronizados anteriores a:
                    </label>
                    <input
                      type="date"
                      max={hoyISO}
                      value={fechaCortePurga}
                      onChange={(e) => setFechaCortePurga(e.target.value)}
                      className="w-full mt-1 p-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2.5 rounded-xl text-xs shadow"
                  >
                    Purgar Sincronizados Locales
                  </button>

                  {resumenPurga && (
                    <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 p-2 rounded-lg font-semibold">
                      {resumenPurga}
                    </div>
                  )}
                </form>
              </div>
            )}

            {provsFiltradosTab.length === 0 ? (
              <div className="bg-white p-4 rounded-xl text-center text-slate-400 text-xs">
                No se encontraron proveedores.
              </div>
            ) : (
              provsFiltradosTab.map((p) => (
                <div
                  key={p.id}
                  className="bg-white p-3 rounded-xl border border-slate-200 flex justify-between items-center text-sm"
                >
                  <div>
                    <div className="font-bold text-slate-800">{p.nombre}</div>
                    <div className="text-xs text-slate-500">
                      {p.telefono_wa ? `WA: ${p.telefono_wa}` : "Sin WhatsApp"}
                    </div>
                  </div>
                  <div className="text-right space-y-0.5">
                    <div>
                      <span className="text-[10px] text-slate-400 mr-1">
                        Por pagar:
                      </span>
                      <span className="font-bold text-slate-800">
                        ${Number(p.saldo_pendiente || 0).toFixed(2)}
                      </span>
                    </div>
                    {Number(p.saldo_a_favor || 0) > 0 && (
                      <div>
                        <span className="text-[10px] text-blue-600 mr-1">
                          A favor:
                        </span>
                        <span className="font-extrabold text-blue-700">
                          ${Number(p.saldo_a_favor || 0).toFixed(2)}
                        </span>
                      </div>
                    )}
                    {Number(p.saldo_por_reembolsar || 0) > 0 && (
                      <div>
                        <span className="text-[10px] text-rose-600 mr-1">
                          Por reembolsar:
                        </span>
                        <span className="font-extrabold text-rose-700">
                          ${Number(p.saldo_por_reembolsar || 0).toFixed(2)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {movimientosProveedor.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="text-xs font-bold text-slate-500 uppercase">
                Historial de Anticipos / Excedentes (
                {movimientosProveedor.length})
              </h3>
              {movimientosProveedor.slice(0, 15).map((mp) => (
                <div
                  key={mp.id}
                  className="bg-white p-2.5 rounded-xl border border-slate-200 flex justify-between items-center text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-800">
                      {mp.proveedor_nombre}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {mp.fecha} • {mp.tipo_movimiento}
                      {mp.metodo_pago ? ` • ${mp.metodo_pago}` : ""}
                      {mp.folio_origen ? ` • Origen: ${mp.folio_origen}` : ""}
                      {mp.motivo || mp.notas
                        ? ` • ${mp.motivo || mp.notas}`
                        : ""}
                    </div>
                  </div>
                  <div
                    className={`font-extrabold ${
                      Number(mp.monto) >= 0 ? "text-blue-700" : "text-slate-600"
                    }`}
                  >
                    {Number(mp.monto) >= 0 ? "+" : "-"}$
                    {Math.abs(Number(mp.monto || 0)).toFixed(2)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "historial" && (
        <div className="p-4 space-y-4">
          {abonoTarget && (
            <form
              onSubmit={handleConfirmarAbono}
              className="border-2 border-emerald-500 rounded-xl p-3 bg-emerald-50 space-y-2.5 shadow"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-emerald-900">
                  Abonar a {abonoTarget.item.folio} —{" "}
                  {abonoTarget.item.proveedor_nombre || "Movimiento"}
                </div>
                <button
                  type="button"
                  onClick={() => setAbonoTarget(null)}
                  className="text-xs text-slate-600 font-bold"
                >
                  Cerrar
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Monto del abono ($)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={abonoMonto}
                    onChange={(e) => setAbonoMonto(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Fecha del pago
                  </label>
                  <input
                    type="date"
                    required
                    max={hoyISO}
                    value={abonoFecha}
                    onChange={(e) => setAbonoFecha(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Método de pago
                  </label>
                  <select
                    value={abonoMetodo}
                    onChange={(e) => setAbonoMetodo(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white font-semibold"
                  >
                    <option value="EFECTIVO">EFECTIVO</option>
                    <option value="TRANSFERENCIA">TRANSFERENCIA</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Referencia / folio SPEI
                  </label>
                  <input
                    type="text"
                    placeholder="Opcional"
                    value={abonoReferencia}
                    onChange={(e) => setAbonoReferencia(e.target.value)}
                    className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
                  />
                </div>
              </div>

              <input
                type="text"
                placeholder="Notas del abono (opcional)"
                value={abonoNotas}
                onChange={(e) => setAbonoNotas(e.target.value)}
                className="w-full border border-slate-300 rounded px-2 py-1.5 text-xs bg-white"
              />

              <button
                type="submit"
                className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                Guardar abono parcial
              </button>
            </form>
          )}

          <div className="flex flex-wrap justify-between items-center gap-2">
            <span className="text-xs font-bold text-slate-500 uppercase">
              Compras de {usuarioActual.nombre}
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {puedeRevisarRetroactivos && usuarios.length > 1 && (
                <select
                  value={filtroUsuarioHistorial}
                  onChange={(e) => setFiltroUsuarioHistorial(e.target.value)}
                  className="text-xs bg-white border border-slate-300 rounded-lg px-2 py-1 font-semibold text-slate-700"
                >
                  <option value="TODOS">Todos los visibles</option>
                  {usuarios
                    .filter((u) => {
                      if (usuarioActual.rol === "admin") return true;
                      return (
                        u.id === usuarioActual.id ||
                        u.supervisor_id === usuarioActual.id
                      );
                    })
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nombre} ({u.rol})
                      </option>
                    ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setSoloPendientesFactura((prev) => !prev)}
                className={`text-xs px-3 py-1 rounded-full font-bold border ${
                  soloPendientesFactura
                    ? "bg-amber-500 text-white border-amber-600"
                    : "bg-white text-slate-700 border-slate-300"
                }`}
              >
                {soloPendientesFactura
                  ? "Mostrando: Pendientes Factura"
                  : "Filtrar Pendientes Factura"}
              </button>
            </div>
          </div>

										<div className="bg-white rounded-xl border border-slate-300 divide-y-2 divide-slate-300 overflow-hidden shadow-sm">
												{comprasPaginadas.length === 0 ? (
														<div className="p-6 text-center text-slate-400 text-sm">
																No hay compras para mostrar.
														</div>
												) : (
														comprasPaginadas.map((c) => {
																const perm = permisosCancelacionMapa[c.id] || {
																		permitido: false,
																		motivoBloqueo: "",
																		fueraVentana: false
																};
																const totalAbs = Math.abs(Number(c.total) || 0);
																const pagadoActual =
																		c.monto_pagado !== undefined
																				? Number(c.monto_pagado)
																				: c.estado_pago === "PAGADA"
																				? totalAbs
																				: 0;
																const saldoActual =
																		c.saldo_pendiente !== undefined
																				? Number(c.saldo_pendiente)
																				: c.cancelado || c.estado_pago === "PAGADA"
																				? 0
																				: totalAbs;
																const abonosDoc = pagosAbonos.filter(
																		(a) =>
																				a.referencia_id === c.id &&
																				(a.tipo_referencia || "COMPRA") === "COMPRA"
																);
																const provDoc = proveedores.find((p) => p.id === c.proveedor_id);
																const tieneSaldoFavor =
																		provDoc && Number(provDoc.saldo_a_favor || 0) > 0;

																return (
																		<div
																				key={c.id}
																				className="p-3.5 space-y-2 text-sm hover:bg-slate-50/70"
																		>
																			<div className="flex justify-between items-start">
																						<div>
																								<div className="font-bold text-slate-800">
																										{c.proveedor_nombre}
																								</div>
																								<div className="text-xs text-slate-500">
																										{c.folio} • {c.fecha} • {c.metodo_pago}
																								</div>
																								{!c.cancelado && saldoActual > 0 && (
																										<div className="text-[11px] text-slate-600 mt-0.5">
																												Pagado: <b>${pagadoActual.toFixed(2)}</b> | Saldo:{" "}
																												<b className="text-amber-700">
																														${saldoActual.toFixed(2)}
																												</b>
																										</div>
																								)}
																						</div>
																						<div className="text-right space-y-1">
																								<div className="font-bold text-slate-900">
																										${Number(c.total || 0).toFixed(2)}
																								</div>
																								<div className="flex flex-col items-end gap-1">
																										<span
																												className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
																														c.cancelado
																																? "bg-red-100 text-red-700"
																																: c.estado_pago === "PAGADA"
																																? "bg-emerald-100 text-emerald-800"
																																: c.estado_pago === "PARCIAL"
																																? "bg-blue-100 text-blue-800"
																																: "bg-amber-100 text-amber-800"
																												}`}
																										>
																												{c.cancelado ? "CANCELADA" : c.estado_pago}
																										</span>
																										<span
																												className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
																														c.synced
																																? "bg-emerald-50 text-emerald-700 border-emerald-200"
																																: "bg-slate-100 text-amber-800 border-amber-300"
																												}`}
																										>
																												{c.synced ? "-Sync OK" : "-Pendiente sync"}
																										</span>
																								</div>
																						</div>
																				</div>

																				{abonosDoc.length > 0 && (
																						<div className="bg-slate-50 rounded-lg p-2 space-y-1 text-[11px] text-slate-600">
																								<div className="font-bold text-slate-700">
																										Abonos registrados ({abonosDoc.length}):
																								</div>
																								{abonosDoc.map((a) => (
																										<div key={a.id} className="flex justify-between">
																												<span>
																														{a.fecha_pago} • {a.metodo_pago}
																														{a.referencia_pago ? ` (${a.referencia_pago})` : ""}
																												</span>
																												<span className="font-bold text-emerald-700">
																														${Number(a.monto || 0).toFixed(2)}
																												</span>
																										</div>
																								))}
																						</div>
																				)}

																				{renderAdjuntosGuardados(c.id)}

																				<div className="flex flex-wrap gap-1.5 items-center border-t border-slate-100 pt-1.5">
																						{!c.cancelado && saldoActual > 0 && (
																								<>
																										<button
																												type="button"
																												onClick={() => {
																														setAbonoTarget({ tipo: "COMPRA", item: c });
																														setAbonoMonto(String(saldoActual));
																														setAbonoFecha(hoyISO);
																														setAbonoMetodo("EFECTIVO");
																												}}
																												className="text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg font-bold"
																										>
																												+ Abonar parcial
																										</button>

																										{tieneSaldoFavor && (
																												<button
																														type="button"
																														onClick={() => handleAplicarSaldo("COMPRA", c)}
																														className="text-[11px] bg-blue-600 hover:bg-blue-700 text-white px-2.5 py-1 rounded-lg font-bold"
																												>
																														Aplicar saldo a favor ($
																														{Number(provDoc.saldo_a_favor).toFixed(2)})
																												</button>
																										)}
																								</>
																						)}

																						{c.es_retroactivo && (
																								<span className="text-[10px] bg-slate-200 text-slate-700 px-2 py-0.5 rounded font-semibold">
																										Retroactiva: {c.motivo_retroactivo}
																								</span>
																						)}

																						{c.estado_revision_admin === "PENDIENTE_REVISION_ADMIN" && (
																								<div className="flex flex-wrap items-center gap-1.5 w-full pt-0.5">
																										<span className="text-[10px] bg-orange-100 text-orange-900 border border-orange-300 px-2 py-0.5 rounded font-bold">
																												Pendiente revisión
																										</span>
																										{puedeRevisarRetroactivos && (
																												<button
																														type="button"
																														onClick={() => handleAprobarRetroactivo("compras", c.id)}
																														className="text-[11px] bg-slate-800 hover:bg-slate-900 text-white px-2.5 py-1 rounded-lg font-bold"
																												>
																														Marcar revisado
																												</button>
																										)}
																								</div>
																						)}

																						{c.es_retroactivo && c.estado_revision_admin === "APROBADO" && (
																								<span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-bold">
																										Revisión admin: OK
																								</span>
																						)}

																						{c.estado_factura === "PENDIENTE_FACTURA" && (
																								<button
																										type="button"
																										onClick={() => handleMarcarFactura("compra", c.id)}
																										className="text-[11px] bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-2.5 py-1 rounded-lg font-bold"
																								>
																										Pendiente Factura — Marcar recibida
																								</button>
																						)}

																						{c.estado_factura === "FACTURADA" && (
																								<span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-bold">
																										Facturada {c.folio_factura ? `#${c.folio_factura}` : ""}
																								</span>
																						)}

																						{c.cancelado || c.estado_pago === "CANCELADA" ? (
																								<div className="w-full text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded">
																										<b>Cancelada:</b> {c.razon_cancelacion || "Sin razón especificada"}
																										{c.fecha_cancelacion ? ` (${c.fecha_cancelacion})` : ""}
																										{c.cancelado_por ? ` • Por: ${c.cancelado_por}` : ""}
																								</div>
																						) : perm.permitido ? (
																								<button
																										type="button"
																										onClick={() => {
																												setItemParaCancelar({
																														tipo: "compra",
																														item: c,
																														fueraVentana: perm.fueraVentana
																												});
																												setRazonCancelacion("");
																										}}
																										className="text-[11px] text-rose-600 hover:underline font-semibold"
																								>
																										{perm.fueraVentana ? "Cancelar (fuera de ventana)" : "Cancelar"}
																								</button>
																						) : (
																								<span className="text-[10px] text-slate-400 italic">
																										{perm.motivoBloqueo}
																								</span>
																						)}
																				</div>
																			
																		</div>
																);
														})
												)}
										</div>

										{comprasVisibles.length > 0 && (
												<div className="flex items-center justify-between pt-2 text-xs text-slate-600">
														<span>
																Página {paginaComprasSegura} de {totalPaginasCompras} ({comprasVisibles.length})
														</span>
														<div className="flex gap-2">
																<button
																		type="button"
																		disabled={paginaComprasSegura <= 1}
																		onClick={() => setPaginaCompras((p) => Math.max(1, p - 1))}
																		className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-semibold disabled:opacity-40"
																>
																		Anterior
																</button>
																<button
																		type="button"
																		disabled={paginaComprasSegura >= totalPaginasCompras}
																		onClick={() =>
																				setPaginaCompras((p) => Math.min(totalPaginasCompras, p + 1))
																		}
																		className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-semibold disabled:opacity-40"
																>
																		Siguiente
																</button>
														</div>
												</div>
										)}

          <div className="space-y-2.5 pt-2">
            <span className="text-xs font-bold text-slate-500 uppercase block">
              Gastos de Caja Chica
            </span>
												

<div className="bg-white rounded-xl border border-slate-300 divide-y-2 divide-slate-300 overflow-hidden shadow-sm">
  {gastosPaginados.length === 0 ? (
    <div className="p-4 text-center text-slate-400 text-xs">
      No hay gastos para mostrar.
    </div>
  ) : (
    gastosPaginados.map((g) => {
      const perm = permisosCancelacionMapa[g.id] || {
        permitido: false,
        motivoBloqueo: "",
        fueraVentana: false
      };
      const renglones = detallesGastosMapa[g.id] || [];
      const montoAbs = Math.abs(Number(g.monto) || 0);
      const pagadoGasto =
        g.monto_pagado !== undefined
          ? Number(g.monto_pagado)
          : g.estado_pago === "PAGADA"
          ? montoAbs
          : 0;
      const saldoGasto =
        g.saldo_pendiente !== undefined
          ? Number(g.saldo_pendiente)
          : g.cancelado || g.estado_pago === "PAGADA"
          ? 0
          : montoAbs;
      const abonosGasto = pagosAbonos.filter(
        (a) => a.referencia_id === g.id && a.tipo_referencia === "GASTO"
      );

      return (
        <div
          key={g.id}
          className="p-3.5 space-y-2 text-sm hover:bg-slate-50/70"
        >
          <div className="flex justify-between items-start">
            <div>
              <div className="font-bold text-slate-800">{g.concepto}</div>
              <div className="text-xs text-slate-500">
                {g.folio} • {g.fecha} • {g.categoria} • {g.metodo_pago}
                {g.cuenta_contable ? ` • Cta: ${g.cuenta_contable}` : ""}
              </div>
              {!g.cancelado && saldoGasto > 0 && (
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Pagado: <b>${pagadoGasto.toFixed(2)}</b> | Saldo:{" "}
                  <b className="text-amber-700">${saldoGasto.toFixed(2)}</b>
                </div>
              )}
            </div>
            <div className="text-right space-y-1">
              <div className="font-bold text-slate-900">
                ${Number(g.monto || 0).toFixed(2)}
              </div>
              <div className="flex flex-col items-end gap-1">
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                    g.cancelado
                      ? "bg-red-100 text-red-700"
                      : g.estado_pago === "PAGADA"
                      ? "bg-emerald-100 text-emerald-800"
                      : g.estado_pago === "PARCIAL"
                      ? "bg-blue-100 text-blue-800"
                      : "bg-amber-100 text-amber-800"
                  }`}
                >
                  {g.cancelado ? "CANCELADA" : g.estado_pago || "PAGADA"}
                </span>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                    g.synced
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-amber-800 border-amber-300"
                  }`}
                >
                  {g.synced ? "-Sync OK" : "-Pendiente sync"}
                </span>
              </div>
            </div>
          </div>

          {renglones.length > 0 && (
            <div className="bg-slate-50 rounded-lg p-2 space-y-1 text-xs text-slate-600">
              {renglones.map((r) => (
                <div key={r.id} className="flex justify-between">
                  <span>
                    {r.concepto} ({r.cantidad} x $
                    {Number(r.precio_unitario || 0).toFixed(2)})
                  </span>
                  <span className="font-semibold">
                    ${Number(r.subtotal || 0).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {abonosGasto.length > 0 && (
            <div className="bg-slate-50 rounded-lg p-2 space-y-1 text-[11px] text-slate-600">
              <div className="font-bold text-slate-700">
                Abonos registrados ({abonosGasto.length}):
              </div>
              {abonosGasto.map((a) => (
                <div key={a.id} className="flex justify-between">
                  <span>
                    {a.fecha_pago} • {a.metodo_pago}
                    {a.referencia_pago ? ` (${a.referencia_pago})` : ""}
                  </span>
                  <span className="font-bold text-emerald-700">
                    ${Number(a.monto || 0).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {renderAdjuntosGuardados(g.id)}

          <div className="flex flex-wrap gap-1.5 items-center border-t border-slate-100 pt-1.5">
            {!g.cancelado && saldoGasto > 0 && (
              <button
                type="button"
                onClick={() => {
                  setAbonoTarget({ tipo: "GASTO", item: g });
                  setAbonoMonto(String(saldoGasto));
                  setAbonoFecha(hoyISO);
                  setAbonoMetodo("EFECTIVO");
                }}
                className="text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1 rounded-lg font-bold"
              >
                + Abonar parcial
              </button>
            )}

            {g.es_retroactivo && (
              <span className="text-[10px] bg-slate-200 text-slate-700 px-2 py-0.5 rounded font-semibold">
                Retroactivo: {g.motivo_retroactivo}
              </span>
            )}

            {g.estado_revision_admin === "PENDIENTE_REVISION_ADMIN" && (
              <div className="flex flex-wrap items-center gap-1.5 w-full pt-0.5">
                <span className="text-[10px] bg-orange-100 text-orange-900 border border-orange-300 px-2 py-0.5 rounded font-bold">
                  Pendiente revisión
                </span>
                {puedeRevisarRetroactivos && (
                  <button
                    type="button"
                    onClick={() =>
                      handleAprobarRetroactivo("gastos_caja_chica", g.id)
                    }
                    className="text-[11px] bg-slate-800 hover:bg-slate-900 text-white px-2.5 py-1 rounded-lg font-bold"
                  >
                    Marcar revisado
                  </button>
                )}
              </div>
            )}

            {g.estado_factura === "PENDIENTE_FACTURA" && (
              <button
                type="button"
                onClick={() => handleMarcarFactura("gasto", g.id)}
                className="text-[11px] bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 px-2.5 py-1 rounded-lg font-bold"
              >
                Pendiente Factura — Marcar recibida
              </button>
            )}

            {g.estado_factura === "FACTURADA" && (
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-bold">
                Facturada {g.folio_factura ? `#${g.folio_factura}` : ""}
              </span>
            )}

            {g.cancelado || g.estado_pago === "CANCELADA" ? (
              <div className="w-full text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded">
                <b>Cancelada:</b> {g.razon_cancelacion || "Sin razón especificada"}
                {g.fecha_cancelacion ? ` (${g.fecha_cancelacion})` : ""}
                {g.cancelado_por ? ` • Por: ${g.cancelado_por}` : ""}
              </div>
            ) : perm.permitido ? (
              <button
                type="button"
                onClick={() => {
                  setItemParaCancelar({
                    tipo: "gasto",
                    item: g,
                    fueraVentana: perm.fueraVentana
                  });
                  setRazonCancelacion("");
                }}
                className="text-[11px] text-rose-600 hover:underline font-semibold"
              >
                {perm.fueraVentana ? "Cancelar (fuera de ventana)" : "Cancelar"}
              </button>
            ) : (
              <span className="text-[10px] text-slate-400 italic">
                {perm.motivoBloqueo}
              </span>
            )}
          </div>
        </div>
      );
    })
  )}
</div>

{gastosVisibles.length > 0 && (
  <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
    <span>
      Página {paginaGastosSegura} de {totalPaginasGastos} ({gastosVisibles.length})
    </span>
    <div className="flex gap-2">
      <button
        type="button"
        disabled={paginaGastosSegura <= 1}
        onClick={() => setPaginaGastos((p) => Math.max(1, p - 1))}
        className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-semibold disabled:opacity-40"
      >
        Anterior
      </button>
      <button
        type="button"
        disabled={paginaGastosSegura >= totalPaginasGastos}
        onClick={() =>
          setPaginaGastos((p) => Math.min(totalPaginasGastos, p + 1))
        }
        className="px-3 py-1 rounded-lg border border-slate-300 bg-white font-semibold disabled:opacity-40"
      >
        Siguiente
      </button>
    </div>
  </div>
)}
          </div>
										
        </div>
      )}

      {tab === "reportes" &&
        (() => {

										const comprasActivas = historialCompras.filter(
            (c) => !c.cancelado && c.estado_pago !== "CANCELADA"
          );
          const gastosActivos = historialGastos.filter(
            (g) => !g.cancelado && g.estado_pago !== "CANCELADA"
          );

          const totalCompras = comprasActivas.reduce(
            (acc, c) => acc + Math.abs(Number(c.total) || 0),
            0
          );
          const totalGastos = gastosActivos.reduce(
            (acc, g) => acc + Math.abs(Number(g.monto) || 0),
            0
          );
										
										const comprasPendientesFactura = historialCompras.filter(esFacturaPendienteActiva);
										const gastosPendientesFactura = historialGastos.filter(esFacturaPendienteActiva);
										const totalFacturasPendientes =
												comprasPendientesFactura.length + gastosPendientesFactura.length;
										const montoFacturasPendientes =
												comprasPendientesFactura.reduce(
														(acc, c) => acc + Math.abs(Number(c.total) || 0),
														0
												) +
												gastosPendientesFactura.reduce(
														(acc, g) => acc + Math.abs(Number(g.monto) || 0),
														0
												);

										const canceladasConFactura = [
												...historialCompras.filter(
														(c) => estaCancelado(c) && c.estado_factura === "PENDIENTE_FACTURA"
												),
												...historialGastos.filter(
														(g) => estaCancelado(g) && g.estado_factura === "PENDIENTE_FACTURA"
												)
										];										

          const totalPdv = movimientosCaja
            .filter((m) => m.tipo === "RETIRO_PDV")
            .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

          const totalCajaGeneral = movimientosCaja
            .filter((m) => m.tipo === "RECEPCION_CAJA_GENERAL")
            .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

          const totalTraspasosEnviados = movimientosCaja
            .filter((m) => m.tipo === "TRASPASO_ENVIADO")
            .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

          const movimientosReferenciados = movimientosCaja.filter(
            (m) =>
              m.tipo === "RETIRO_PDV" ||
              m.tipo === "RECEPCION_CAJA_GENERAL" ||
              m.referencia_externa ||
              m.traspaso_id
          );

          return (
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">
                    Ingresos desde PDV
                  </div>
                  <div className="text-base font-extrabold text-emerald-700 mt-0.5">
                    ${totalPdv.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">
                    Caja General recibida
                  </div>
                  <div className="text-base font-extrabold text-slate-900 mt-0.5">
                    ${totalCajaGeneral.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">
                    Compras activas
                  </div>
                  <div className="text-base font-extrabold text-blue-700 mt-0.5">
                    ${totalCompras.toFixed(2)}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                  <div className="text-[10px] font-bold text-slate-500 uppercase">
                    Gastos caja chica
                  </div>
                  <div className="text-base font-extrabold text-rose-700 mt-0.5">
                    ${totalGastos.toFixed(2)}
                  </div>
                </div>
																
              </div>

														<div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-slate-600 uppercase">
                    Facturas pendientes activas
                  </h2>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                    {totalFacturasPendientes} doc. ({comprasPendientesFactura.length}C / {gastosPendientesFactura.length}G)
                  </span>
                </div>

                <div className="text-lg font-extrabold text-amber-800">
                  ${montoFacturasPendientes.toFixed(2)}
                </div>

                {canceladasConFactura.length > 0 && (
                  <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 px-2 py-1 rounded-lg">
                    Excluidas por cancelación: <b>{canceladasConFactura.length}</b>
                  </div>
                )}
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-1.5 text-xs">
                <h2 className="text-xs font-bold text-slate-600 uppercase">
                  Amarres de Efectivo y Traspasos QR
                </h2>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Efectivo disponible actual:
                  </span>
                  <span className="font-extrabold text-emerald-800">
                    ${Number(resumenEfectivo.disponible || 0).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Traspasos enviados (QR):
                  </span>
                  <span className="font-bold text-amber-700">
                    ${totalTraspasosEnviados.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">
                    Traspasos recibidos (QR):
                  </span>
                  <span className="font-bold text-emerald-700">
                    $
                    {Number(resumenEfectivo.traspasosRecibidos || 0).toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-2">
                <h2 className="text-xs font-bold text-slate-600 uppercase">
                  Bitácora de Referencias (PDV / Caja General / QR)
                </h2>
                {movimientosReferenciados.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Sin movimientos con referencia o traspaso en el alcance
                    actual.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {movimientosReferenciados.map((m) => (
                      <div
                        key={m.id}
                        className="py-2 flex justify-between items-start gap-2"
                      >
                        <div>
                          <div className="font-bold text-slate-800">
                            {m.tipo}{" "}
                            {m.origen_tipo ? `(${m.origen_tipo})` : ""}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {m.fecha} • {m.usuario_nombre || m.usuario_id}
                            {m.referencia_externa
                              ? ` • Ref: ${m.referencia_externa}`
                              : ""}
                            {m.traspaso_id ? ` • ${m.traspaso_id}` : ""}
                          </div>
                          {m.motivo && (
                            <div className="text-[11px] text-slate-600">
                              {m.motivo}
                            </div>
                          )}
                        </div>
                        <div className="font-extrabold text-slate-900 whitespace-nowrap">
                          ${Number(m.monto || 0).toFixed(2)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

      {ultimaCompra && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl">
            <h3 className="font-bold text-lg text-emerald-800">
              ¡Nota Guardada!
            </h3>
            <p className="text-sm text-slate-600">
              Folio: <b>{ultimaCompra.compra.folio}</b>
              <br />
              Fecha operación: <b>{ultimaCompra.compra.fecha}</b>
              <br />
              Total:{" "}
              <b>${Number(ultimaCompra.compra.total || 0).toFixed(2)}</b> (
              {ultimaCompra.compra.metodo_pago})
            </p>

            <a
              href={construirEnlaceWhatsApp(
                ultimaCompra.compra,
                ultimaCompra.detalles,
                ultimaCompra.tel
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full text-center bg-green-500 hover:bg-green-600 text-white font-bold py-3 rounded-xl text-base shadow"
            >
              Enviar por WhatsApp
            </a>

            <button
              type="button"
              onClick={() => setUltimaCompra(null)}
              className="w-full text-center py-2 text-sm text-slate-500 font-semibold"
            >
              Cerrar y continuar
            </button>
          </div>
        </div>
      )}

      {itemParaCancelar && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleConfirmarCancelacion}
            className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-3 shadow-xl"
          >
            <h3 className="font-bold text-base text-rose-700">
              Cancelar {itemParaCancelar.item.folio}
            </h3>
            <p className="text-xs text-slate-600">
              El movimiento quedará registrado como <b>CANCELADA</b> con su
              razón. Después podrás crear uno nuevo si necesitas corregirlo.
            </p>
            {itemParaCancelar.fueraVentana && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-300 p-2 rounded-lg font-semibold">
                Movimiento anterior a ayer: requiere motivo detallado (mín. 15
                caracteres) y quedará marcado para auditoría.
              </p>
            )}
            <div>
              <label className="text-xs font-semibold text-slate-700">
                Razón de cancelación (obligatoria)
              </label>
              <textarea
                rows={2}
                required
                placeholder="Ej. Kilos mal capturados, proveedor equivocado, transferencia duplicada..."
                value={razonCancelacion}
                onChange={(e) => setRazonCancelacion(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setItemParaCancelar(null);
                  setRazonCancelacion("");
                }}
                className="flex-1 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-600"
              >
                Volver
              </button>
              <button
                type="submit"
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
              >
                Confirmar Cancelación
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
