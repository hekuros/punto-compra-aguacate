import React, { useState, useEffect } from "react";
import { db, inicializarDatosLocales, actualizarPrecioProducto } from "./db";
import {
  registrarOperacionAguacate,
  registrarGastoCajaChica,
  marcarGastoComoPagado,
  cancelarCompraConRazon,
  cancelarGastoConRazon,
  registrarMovimientoEfectivo,
  calcularEfectivoEnMano,
  marcarCompraComoPagada,
  construirEnlaceWhatsApp
} from "./operaciones";
import { comprimirImagen } from "./fotos";
import {
  sincronizarConSupabase,
  exportarComprasCSVParaOdoo
} from "./sync";

const CATEGORIAS_GASTO = [
  "comidas",
  "refacciones",
  "materiales",
  "talleres",
  "labor",
  "servicios"
];

export default function App() {
  const [usuarios, setUsuarios] = useState([]);
  const [usuarioActivo, setUsuarioActivo] = useState(null);
  const [usuarioSeleccionadoId, setUsuarioSeleccionadoId] = useState("usr-1");
  const [pinInput, setPinInput] = useState("");
  const [errorPin, setErrorPin] = useState("");

  const [tab, setTab] = useState("compra");
  const [productos, setProductos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [comprasPendientes, setComprasPendientes] = useState([]);
  const [historialCompras, setHistorialCompras] = useState([]);
  const [gastosPendientes, setGastosPendientes] = useState([]);
  const [gastosRecientes, setGastosRecientes] = useState([]);
  const [efectivoInfo, setEfectivoInfo] = useState({
    entradas: 0,
    salidasComprasEfectivo: 0,
    salidasGastosEfectivo: 0,
    disponible: 0
  });

  const [tipoMovimiento, setTipoMovimiento] = useState("COMPRA");
  const [proveedorNombre, setProveedorNombre] = useState("Publico en General");
  const [telefonoWa, setTelefonoWa] = useState("");
  const [condicion, setCondicion] = useState("CONTADO");
  const [metodoPago, setMetodoPago] = useState("EFECTIVO");
  const [kilosPorProducto, setKilosPorProducto] = useState({});
  const [preciosPorProducto, setPreciosPorProducto] = useState({});
  const [fotoCompraBlob, setFotoCompraBlob] = useState(null);
  const [fotoCompraPreview, setFotoCompraPreview] = useState("");

  const [proveedorGasto, setProveedorGasto] = useState("");
  const [categoriaGasto, setCategoriaGasto] = useState("comidas");
  const [conceptoGasto, setConceptoGasto] = useState("");
  const [montoGasto, setMontoGasto] = useState("");
  const [condicionGasto, setCondicionGasto] = useState("CONTADO");
  const [metodoGasto, setMetodoGasto] = useState("EFECTIVO");
  const [pagadoAlInstante, setPagadoAlInstante] = useState(true);
  const [fotoGastoBlob, setFotoGastoBlob] = useState(null);
  const [fotoGastoPreview, setFotoGastoPreview] = useState("");

  const [montoEfectivoMov, setMontoEfectivoMov] = useState("");
  const [tipoEfectivoMov, setTipoEfectivoMov] = useState("FONDO_INICIAL");
  const [conceptoEfectivoMov, setConceptoEfectivoMov] = useState("");

  const [itemParaCancelar, setItemParaCancelar] = useState(null);
  const [razonCancelacion, setRazonCancelacion] = useState("");

  const [syncing, setSyncing] = useState(false);
  const [mensajeAviso, setMensajeAviso] = useState("");
  const [ultimaCompra, setUltimaCompra] = useState(null);

  useEffect(() => {
    cargarCatalogosIniciales();
  }, []);

  useEffect(() => {
    if (usuarioActivo) {
      cargarDatosOperativos(usuarioActivo.id);
    }
  }, [usuarioActivo]);

  async function cargarCatalogosIniciales() {
    await inicializarDatosLocales();
    const usrs = await db.usuarios.toArray();
    setUsuarios(usrs);
    if (usrs.length > 0 && !usuarioSeleccionadoId) {
      setUsuarioSeleccionadoId(usrs[0].id);
    }
  }

  async function cargarDatosOperativos(usrId) {
    const prods = await db.productos.orderBy("orden").toArray();
    setProductos(prods);

    const preciosInit = {};
    prods.forEach((p) => {
      preciosInit[p.id] = p.precio_base_hoy;
    });
    setPreciosPorProducto(preciosInit);

    const provs = await db.proveedores.toArray();
    setProveedores(provs);

    const todasCompras = await db.compras.toArray();
    const ordenadas = todasCompras.sort((a, b) =>
      (b.updated_at || b.fecha || "").localeCompare(a.updated_at || a.fecha || "")
    );
    setHistorialCompras(ordenadas.slice(0, 30));
    setComprasPendientes(
      ordenadas.filter((c) => !c.cancelado && c.estado_pago === "PENDIENTE")
    );

    const gastos = await db.gastos_caja_chica.toArray();
    const gastosOrdenados = gastos.sort((a, b) =>
      (b.updated_at || b.fecha || "").localeCompare(a.updated_at || a.fecha || "")
    );
    setGastosPendientes(
      gastosOrdenados.filter((g) => !g.cancelado && g.estado_pago === "PENDIENTE")
    );
    setGastosRecientes(gastosOrdenados.slice(0, 20));

    const infoEf = await calcularEfectivoEnMano(usrId);
    setEfectivoInfo(infoEf);
  }

  function handleLoginPin(e) {
    e.preventDefault();
    const usr = usuarios.find((u) => u.id === usuarioSeleccionadoId);
    if (usr && usr.pin === pinInput.trim()) {
      setUsuarioActivo(usr);
      setPinInput("");
      setErrorPin("");
    } else {
      setErrorPin("PIN incorrecto. Verifica e intenta de nuevo.");
    }
  }

  function handleCondicionGastoChange(nuevaCondicion) {
    setCondicionGasto(nuevaCondicion);
    if (nuevaCondicion === "CREDITO") {
      setPagadoAlInstante(false);
    } else if (metodoGasto === "EFECTIVO") {
      setPagadoAlInstante(true);
    }
  }

  function handleMetodoGastoChange(nuevoMetodo) {
    setMetodoGasto(nuevoMetodo);
    if (nuevoMetodo === "TRANSFERENCIA") {
      setPagadoAlInstante(false);
    } else if (condicionGasto === "CONTADO") {
      setPagadoAlInstante(true);
    }
  }

  async function handleSeleccionarFoto(e, destino) {
    const archivo = e.target.files?.[0];
    if (!archivo) return;

    try {
      const comprimida = await comprimirImagen(archivo, 1024, 0.75);
      const urlPreview = URL.createObjectURL(comprimida);

      if (destino === "compra") {
        setFotoCompraBlob(comprimida);
        setFotoCompraPreview(urlPreview);
      } else {
        setFotoGastoBlob(comprimida);
        setFotoGastoPreview(urlPreview);
      }
    } catch (err) {
      alert(err.message);
    }
  }

  async function guardarFotoEnDexie(blob, referenciaId, tipoReferencia) {
    if (!blob) return;
    await db.fotos_adjuntas.add({
      id: `foto-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      referencia_id: referenciaId,
      tipo_referencia: tipoReferencia,
      fecha: new Date().toISOString().slice(0, 10),
      synced: false,
      foto_url: "",
      blob
    });
  }

  function handleKilosChange(prodId, valor) {
    setKilosPorProducto((prev) => ({ ...prev, [prodId]: valor }));
  }

  function handlePrecioChange(prodId, valor) {
    const valNum = Number(valor) || 0;
    setPreciosPorProducto((prev) => ({ ...prev, [prodId]: valNum }));
    actualizarPrecioProducto(prodId, valNum);
  }

  function calcularTotalNota() {
    const signo = tipoMovimiento === "DEVOLUCION" ? -1 : 1;
    const sumaAbs = productos.reduce((acc, p) => {
      const kg = Math.abs(Number(kilosPorProducto[p.id]) || 0);
      const precio = Number(preciosPorProducto[p.id]) || 0;
      return acc + kg * precio;
    }, 0);
    return Number((sumaAbs * signo).toFixed(2));
  }

  async function handleGuardarCompra(e) {
    e.preventDefault();
    const renglones = productos.map((p) => ({
      producto_id: p.id,
      producto: p.nombre,
      kilos: Number(kilosPorProducto[p.id]) || 0,
      precio_kilo: Number(preciosPorProducto[p.id]) || 0
    }));

    try {
      const { compra, detalles } = await registrarOperacionAguacate({
        usuario: usuarioActivo,
        proveedorNombre,
        tipoMovimiento,
        condicion,
        metodoPago,
        renglonesEntrada: renglones
      });

      if (fotoCompraBlob) {
        await guardarFotoEnDexie(fotoCompraBlob, compra.id, "COMPRA");
      }

      const nombreLimpio = proveedorNombre.trim();
      if (
        nombreLimpio &&
        nombreLimpio.toLowerCase() !== "publico en general" &&
        nombreLimpio.toLowerCase() !== "p\u00fablico en general"
      ) {
        const existeProv = await db.proveedores
          .where("nombre")
          .equalsIgnoreCase(nombreLimpio)
          .first();
        if (!existeProv) {
          await db.proveedores.add({
            id: `prov-${Date.now()}`,
            nombre: nombreLimpio,
            telefono_wa: telefonoWa.trim(),
            dias_credito: condicion === "CREDITO" ? 7 : 0,
            saldo_pendiente: 0,
            activo: true
          });
        }
      }

      setUltimaCompra({ compra, detalles, tel: telefonoWa });
      setKilosPorProducto({});
      setFotoCompraBlob(null);
      setFotoCompraPreview("");
      setMensajeAviso(`Guardado ${compra.folio} por ${usuarioActivo.nombre}.`);
      await cargarDatosOperativos(usuarioActivo.id);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleGuardarGastoCajaChica(e) {
    e.preventDefault();
    try {
      const gasto = await registrarGastoCajaChica({
        usuario: usuarioActivo,
        proveedorNombre: proveedorGasto,
        categoria: categoriaGasto,
        concepto: conceptoGasto,
        monto: montoGasto,
        condicion: condicionGasto,
        metodoPago: metodoGasto,
        pagadoAlInstante
      });

      if (fotoGastoBlob) {
        await guardarFotoEnDexie(fotoGastoBlob, gasto.id, "GASTO_CAJA_CHICA");
      }

      setProveedorGasto("");
      setConceptoGasto("");
      setMontoGasto("");
      setFotoGastoBlob(null);
      setFotoGastoPreview("");
      setMensajeAviso(`Gasto ${gasto.folio} guardado (${gasto.estado_pago}).`);
      await cargarDatosOperativos(usuarioActivo.id);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleMarcarGastoPagado(gastoId) {
    if (confirm("Confirmas que este gasto de caja chica o transferencia ya quedo pagado?")) {
      await marcarGastoComoPagado(gastoId);
      setMensajeAviso("Gasto marcado como PAGADA.");
      await cargarDatosOperativos(usuarioActivo.id);
    }
  }

  async function handleConfirmarCancelacion(e) {
    e.preventDefault();
    if (!itemParaCancelar) return;

    try {
      if (!razonCancelacion.trim()) {
        alert("La razon de cancelacion es obligatoria.");
        return;
      }

      if (itemParaCancelar.tipo === "compra") {
        await cancelarCompraConRazon(
          itemParaCancelar.item.id,
          razonCancelacion,
          usuarioActivo
        );
        setMensajeAviso(`Compra ${itemParaCancelar.item.folio} cancelada.`);
      } else {
        await cancelarGastoConRazon(
          itemParaCancelar.item.id,
          razonCancelacion,
          usuarioActivo
        );
        setMensajeAviso(`Gasto ${itemParaCancelar.item.folio} cancelado.`);
      }

      setItemParaCancelar(null);
      setRazonCancelacion("");
      await cargarDatosOperativos(usuarioActivo.id);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleRegistrarEfectivo(e) {
    e.preventDefault();
    try {
      await registrarMovimientoEfectivo({
        usuario: usuarioActivo,
        tipo: tipoEfectivoMov,
        concepto: conceptoEfectivoMov,
        monto: montoEfectivoMov
      });
      setMontoEfectivoMov("");
      setConceptoEfectivoMov("");
      setMensajeAviso("Movimiento de efectivo actualizado.");
      await cargarDatosOperativos(usuarioActivo.id);
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleMarcarPagada(compraId) {
    if (confirm("Confirmas que ya se realizo el pago y se aviso al proveedor?")) {
      await marcarCompraComoPagada(compraId);
      await cargarDatosOperativos(usuarioActivo.id);
    }
  }

  async function handleSincronizar() {
    setSyncing(true);
    try {
      const res = await sincronizarConSupabase();
      setMensajeAviso(res.msg || "Sincronizacion completada.");
      await cargarDatosOperativos(usuarioActivo.id);
    } catch (err) {
      setMensajeAviso(`Error al sincronizar: ${err.message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleExportarCSV() {
    try {
      await exportarComprasCSVParaOdoo();
      setMensajeAviso("CSV para Odoo descargado.");
    } catch (err) {
      alert(`Error al exportar CSV: ${err.message}`);
    }
  }

  if (!usuarioActivo) {
    return (
      <div className="max-w-md mx-auto min-h-screen bg-slate-100 flex items-center justify-center p-4 font-sans">
        <form
          onSubmit={handleLoginPin}
          className="bg-white p-6 rounded-2xl shadow-md border border-slate-200 w-full space-y-4"
        >
          <h1 className="text-xl font-extrabold text-emerald-800">
            Punto de Compra y Caja Chica
          </h1>
          <p className="text-xs text-slate-500">
            Identificacion local sin internet. Selecciona quien opera en campo e ingresa su PIN.
          </p>

          <div>
            <label className="text-xs font-semibold text-slate-600">Responsable</label>
            <select
              value={usuarioSeleccionadoId}
              onChange={(e) => setUsuarioSeleccionadoId(e.target.value)}
              className="w-full mt-1 p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-base font-semibold"
            >
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-slate-600">PIN de acceso</label>
            <input
              type="password"
              inputMode="numeric"
              placeholder="Ej. 1234"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              className="w-full mt-1 p-2.5 border border-slate-300 rounded-xl text-center text-lg tracking-widest font-bold"
            />
          </div>

          {errorPin && <p className="text-xs text-red-600 font-semibold">{errorPin}</p>}

          <button
            type="submit"
            className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-base shadow"
          >
            Iniciar Jornada
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto min-h-screen bg-slate-100 flex flex-col font-sans pb-20">
      <header className="bg-emerald-700 text-white p-3.5 sticky top-0 z-10 shadow">
        <div className="flex justify-between items-center gap-2">
          <div>
            <h1 className="text-base font-bold leading-tight">Compra y Caja Chica</h1>
            <p className="text-[11px] text-emerald-100">
              Responsable: <b>{usuarioActivo.nombre}</b> - Efectivo:{" "}
              <b>${efectivoInfo.disponible.toFixed(2)}</b>
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSincronizar}
              disabled={syncing}
              className="text-xs bg-emerald-800 hover:bg-emerald-900 px-2.5 py-1.5 rounded-lg border border-emerald-400 font-semibold"
            >
              {syncing ? "Subiendo..." : "Sync"}
            </button>
            <button
              type="button"
              onClick={handleExportarCSV}
              className="text-xs bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1.5 rounded-lg border border-emerald-300 font-semibold"
            >
              CSV Odoo
            </button>
            <button
              type="button"
              onClick={() => setUsuarioActivo(null)}
              className="text-xs bg-emerald-950 hover:bg-black px-2 py-1.5 rounded-lg font-semibold"
            >
              Salir
            </button>
          </div>
        </div>
        {mensajeAviso && (
          <p className="text-[11px] text-emerald-100 mt-1 bg-emerald-800/70 px-2 py-1 rounded">
            {mensajeAviso}
          </p>
        )}
      </header>

      <div className="flex bg-white border-b border-slate-200 text-xs font-bold">
        <button
          type="button"
          onClick={() => setTab("compra")}
          className={`flex-1 py-3 border-b-2 ${
            tab === "compra"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Compra / Dev
        </button>
        <button
          type="button"
          onClick={() => setTab("caja")}
          className={`flex-1 py-3 border-b-2 ${
            tab === "caja"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Caja Chica
        </button>
        <button
          type="button"
          onClick={() => setTab("pendientes")}
          className={`flex-1 py-3 border-b-2 flex items-center justify-center gap-1 ${
            tab === "pendientes"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Credito
          {comprasPendientes.length > 0 && (
            <span className="bg-amber-500 text-white text-[10px] px-1.5 py-0.5 rounded-full">
              {comprasPendientes.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab("historial")}
          className={`flex-1 py-3 border-b-2 ${
            tab === "historial"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Historial
        </button>
      </div>

      {tab === "compra" && (
        <form onSubmit={handleGuardarCompra} className="p-3.5 space-y-3">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTipoMovimiento("COMPRA")}
                className={`py-2 rounded-lg text-xs font-extrabold border ${
                  tipoMovimiento === "COMPRA"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-slate-50 text-slate-600 border-slate-300"
                }`}
              >
                COMPRA
              </button>
              <button
                type="button"
                onClick={() => setTipoMovimiento("DEVOLUCION")}
                className={`py-2 rounded-lg text-xs font-extrabold border ${
                  tipoMovimiento === "DEVOLUCION"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-slate-50 text-slate-600 border-slate-300"
                }`}
              >
                DEVOLUCION
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600">
                Proveedor (o Publico en General)
              </label>
              <input
                type="text"
                list="lista-proveedores"
                value={proveedorNombre}
                onChange={(e) => setProveedorNombre(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
              <datalist id="lista-proveedores">
                {proveedores.map((p) => (
                  <option key={p.id} value={p.nombre} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600">
                WhatsApp (opcional)
              </label>
              <input
                type="tel"
                placeholder="10 digitos"
                value={telefonoWa}
                onChange={(e) => setTelefonoWa(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">Condicion</label>
                <select
                  value={condicion}
                  onChange={(e) => setCondicion(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold"
                >
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Credito</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Metodo</label>
                <select
                  value={metodoPago}
                  onChange={(e) => setMetodoPago(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
            </div>

            <div className="pt-1">
              <label className="block w-full text-center bg-slate-100 hover:bg-slate-200 border border-dashed border-slate-400 text-slate-700 font-semibold py-2 px-3 rounded-xl text-xs cursor-pointer">
                {fotoCompraPreview
                  ? "Cambiar foto de recibo / producto"
                  : "Tomar foto de recibo / comprobante / producto"}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handleSeleccionarFoto(e, "compra")}
                />
              </label>
              {fotoCompraPreview && (
                <div className="mt-2">
                  <img
                    src={fotoCompraPreview}
                    alt="Comprobante de compra"
                    className="w-full h-36 object-cover rounded-lg border border-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setFotoCompraBlob(null);
                      setFotoCompraPreview("");
                    }}
                    className="mt-1 text-[11px] text-rose-600 font-semibold"
                  >
                    Quitar foto
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-2">
            <h2 className="text-xs font-bold text-slate-500 uppercase">
              Kilos por Calibre
            </h2>
            {productos.map((prod) => {
              const kg = Math.abs(Number(kilosPorProducto[prod.id]) || 0);
              const precio = Number(preciosPorProducto[prod.id]) || 0;
              const signo = tipoMovimiento === "DEVOLUCION" ? -1 : 1;
              const subtotal = kg * precio * signo;

              return (
                <div
                  key={prod.id}
                  className="p-2 border border-slate-100 rounded-lg bg-slate-50/60 space-y-1"
                >
                  <div className="flex justify-between items-center text-sm font-semibold">
                    <span>{prod.nombre}</span>
                    <span className="text-emerald-700 font-bold">
                      ${subtotal.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-[10px] text-slate-500">Precio/kg ($)</span>
                      <input
                        type="number"
                        step="0.5"
                        value={preciosPorProducto[prod.id] ?? ""}
                        onChange={(e) => handlePrecioChange(prod.id, e.target.value)}
                        className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-700">Kilos</span>
                      <input
                        type="number"
                        step="0.1"
                        placeholder="0.0"
                        value={kilosPorProducto[prod.id] ?? ""}
                        onChange={(e) => handleKilosChange(prod.id, e.target.value)}
                        className="w-full p-1.5 text-base bg-white border-2 border-emerald-500/60 rounded text-right font-bold"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="sticky bottom-0 bg-white p-3 border-t border-slate-200 shadow-lg rounded-xl flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] text-slate-500 font-semibold">Total nota</div>
              <div className="text-xl font-extrabold text-emerald-800">
                ${calcularTotalNota().toFixed(2)}
              </div>
            </div>
            <button
              type="submit"
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 px-5 rounded-xl text-sm shadow"
            >
              Guardar {tipoMovimiento === "DEVOLUCION" ? "Devolucion" : "Compra"}
            </button>
          </div>
        </form>
      )}

      {tab === "caja" && (
        <div className="p-3.5 space-y-3">
          <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-1.5 text-xs">
            <div className="font-bold text-slate-700 text-sm">
              Arqueo en Calle - {usuarioActivo.nombre}
            </div>
            <div className="flex justify-between">
              <span>Entradas / Fondos / Ventas ef.:</span>
              <span className="font-semibold text-emerald-700">
                +${efectivoInfo.entradas.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Compras aguacate pagadas en efectivo:</span>
              <span className="font-semibold text-rose-600">
                -${efectivoInfo.salidasComprasEfectivo.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Gastos caja chica pagados en efectivo:</span>
              <span className="font-semibold text-rose-600">
                -${efectivoInfo.salidasGastosEfectivo.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between border-t pt-1.5 text-sm font-extrabold text-slate-900">
              <span>Efectivo disponible en mano:</span>
              <span>${efectivoInfo.disponible.toFixed(2)}</span>
            </div>
          </div>

          {gastosPendientes.length > 0 && (
            <div className="bg-amber-50/70 p-3 rounded-xl border border-amber-200 shadow-sm space-y-2">
              <h2 className="text-xs font-extrabold text-amber-800 uppercase">
                Gastos Pendientes de Pago ({gastosPendientes.length})
              </h2>
              {gastosPendientes.map((g) => (
                <div
                  key={g.id}
                  className="bg-white p-2.5 rounded-lg border border-amber-200 space-y-1.5 text-xs"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="font-bold text-slate-800 capitalize">
                        {g.categoria}: {g.concepto}
                      </div>
                      <div className="text-[11px] text-slate-600 font-medium">
                        Proveedor: <b>{g.proveedor_nombre || "Sin especificar"}</b>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {g.folio} - {g.fecha} - {g.usuario_nombre} - {g.condicion || "CONTADO"} -{" "}
                        {g.metodo_pago}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-extrabold text-amber-700">
                        ${Number(g.monto).toFixed(2)}
                      </div>
                      <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded">
                        PENDIENTE
                      </span>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleMarcarGastoPagado(g.id)}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-1.5 rounded-lg text-xs"
                    >
                      Marcar como Pagado
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setItemParaCancelar({ tipo: "gasto", item: g });
                        setRazonCancelacion("");
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 font-semibold text-xs"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleGuardarGastoCajaChica}
            className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-2.5"
          >
            <h2 className="text-xs font-bold text-slate-600 uppercase">
              Registrar Gasto de Caja Chica
            </h2>

            <div>
              <label className="text-xs font-semibold text-slate-600">Proveedor</label>
              <input
                type="text"
                list="lista-proveedores"
                placeholder="Nombre del proveedor o comercio"
                value={proveedorGasto}
                onChange={(e) => setProveedorGasto(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">Categoria</label>
                <select
                  value={categoriaGasto}
                  onChange={(e) => setCategoriaGasto(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold capitalize"
                >
                  {CATEGORIAS_GASTO.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Condicion</label>
                <select
                  value={condicionGasto}
                  onChange={(e) => handleCondicionGastoChange(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  <option value="CONTADO">Contado</option>
                  <option value="CREDITO">Credito</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">Metodo de Pago</label>
                <select
                  value={metodoGasto}
                  onChange={(e) => handleMetodoGastoChange(e.target.value)}
                  className="w-full mt-1 p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold"
                >
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="TRANSFERENCIA">Transferencia</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Monto ($)</label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="0.00"
                  value={montoGasto}
                  onChange={(e) => setMontoGasto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold text-right"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-600">Concepto</label>
              <input
                type="text"
                placeholder="Ej. Comida cuadrilla, llanta, taller..."
                value={conceptoGasto}
                onChange={(e) => setConceptoGasto(e.target.value)}
                className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <label className="flex items-center gap-2 pt-1 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={pagadoAlInstante}
                onChange={(e) => setPagadoAlInstante(e.target.checked)}
                className="w-4 h-4 accent-emerald-600 rounded"
              />
              <span>
                Marcar como pagado al instante (si no, queda <b>PENDIENTE</b> para pagar despues)
              </span>
            </label>

            <div>
              <label className="block w-full text-center bg-slate-100 hover:bg-slate-200 border border-dashed border-slate-400 text-slate-700 font-semibold py-2 px-3 rounded-xl text-xs cursor-pointer">
                {fotoGastoPreview
                  ? "Cambiar foto de recibo / ticket"
                  : "Tomar foto de recibo / ticket"}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => handleSeleccionarFoto(e, "gasto")}
                />
              </label>
              {fotoGastoPreview && (
                <img
                  src={fotoGastoPreview}
                  alt="Recibo de caja chica"
                  className="mt-2 w-full h-32 object-cover rounded-lg border border-slate-200"
                />
              )}
            </div>

            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl text-sm shadow"
            >
              Guardar Gasto
            </button>
          </form>

          <form
            onSubmit={handleRegistrarEfectivo}
            className="bg-white p-3 rounded-xl border border-slate-200 shadow-sm space-y-2"
          >
            <h2 className="text-xs font-bold text-slate-600 uppercase">
              Fondo / Efectivo de Ventas en Calle
            </h2>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={tipoEfectivoMov}
                onChange={(e) => setTipoEfectivoMov(e.target.value)}
                className="p-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold"
              >
                <option value="FONDO_INICIAL">Fondo inicial</option>
                <option value="VENTA_EFECTIVO">Efectivo de ventas</option>
                <option value="RETIRO">Entrega / Retiro</option>
              </select>
              <input
                type="number"
                step="0.5"
                placeholder="Monto ($)"
                value={montoEfectivoMov}
                onChange={(e) => setMontoEfectivoMov(e.target.value)}
                className="p-2 border border-slate-300 rounded-lg text-sm font-bold"
              />
            </div>
            <input
              type="text"
              placeholder="Nota o referencia (opcional)"
              value={conceptoEfectivoMov}
              onChange={(e) => setConceptoEfectivoMov(e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-lg text-xs"
            />
            <button
              type="submit"
              className="w-full bg-slate-800 hover:bg-slate-900 text-white font-bold py-2 rounded-xl text-xs"
            >
              Registrar Movimiento de Efectivo
            </button>
          </form>

          <div className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-500 uppercase">
              Ultimos Gastos Registrados
            </h3>
            {gastosRecientes.map((g) => {
              const estaCancelado = g.cancelado || g.estado_pago === "CANCELADA";
              return (
                <div
                  key={g.id}
                  className={`p-2.5 rounded-lg border text-xs space-y-1.5 ${
                    estaCancelado
                      ? "bg-rose-50/40 border-rose-200 opacity-85"
                      : "bg-white border-slate-200"
                  }`}
                >
                  <div className="flex justify-between items-center">
                    <div>
                      <div
                        className={`font-bold capitalize ${
                          estaCancelado ? "line-through text-slate-500" : "text-slate-800"
                        }`}
                      >
                        {g.categoria}: {g.concepto}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {g.folio} - {g.proveedor_nombre || "Sin prov."} - {g.usuario_nombre} -{" "}
                        {g.metodo_pago}
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        className={`font-extrabold ${
                          estaCancelado ? "line-through text-slate-400" : "text-rose-600"
                        }`}
                      >
                        -${Number(g.monto).toFixed(2)}
                      </div>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          estaCancelado
                            ? "bg-rose-100 text-rose-800"
                            : (g.estado_pago || "PAGADA") === "PAGADA"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {estaCancelado ? "CANCELADA" : g.estado_pago || "PAGADA"}
                      </span>
                    </div>
                  </div>

                  {estaCancelado ? (
                    <div className="text-[11px] text-rose-700 bg-rose-100/70 border border-rose-200 px-2 py-1 rounded">
                      <b>Razon de cancelacion:</b>{" "}
                      {g.razon_cancelacion || "Sin razon especificada"}
                      {g.fecha_cancelacion ? ` (${g.fecha_cancelacion})` : ""}
                    </div>
                  ) : (
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setItemParaCancelar({ tipo: "gasto", item: g });
                          setRazonCancelacion("");
                        }}
                        className="text-[11px] text-rose-600 hover:underline font-semibold"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === "pendientes" && (
        <div className="p-3.5 space-y-2.5">
          {comprasPendientes.length === 0 ? (
            <div className="bg-white p-6 rounded-xl text-center text-slate-400 text-sm">
              No hay compras pendientes a credito.
            </div>
          ) : (
            comprasPendientes.map((c) => (
              <div
                key={c.id}
                className="bg-white p-3.5 rounded-xl border border-amber-200 shadow-sm space-y-2"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <span className="text-xs font-bold text-slate-400">{c.folio}</span>
                    <h3 className="font-bold text-slate-800 text-sm">{c.proveedor_nombre}</h3>
                    <p className="text-xs text-slate-500">
                      {c.fecha} - {c.metodo_pago} - {c.usuario_nombre}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-base font-extrabold text-amber-600">
                      ${Number(c.total).toFixed(2)}
                    </span>
                    <div className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded mt-1">
                      {c.estado_pago}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleMarcarPagada(c.id)}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2 rounded-lg text-xs"
                >
                  Marcar como Pagada
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "historial" && (
        <div className="p-3.5 space-y-2">
          {historialCompras.length === 0 ? (
            <div className="bg-white p-6 rounded-xl text-center text-slate-400 text-sm">
              Sin movimientos registrados todavia.
            </div>
          ) : (
            historialCompras.map((c) => {
              const estaCancelada = c.cancelado || c.estado_pago === "CANCELADA";
              return (
                <div
                  key={c.id}
                  className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                    estaCancelada
                      ? "bg-rose-50/40 border-rose-200 opacity-85"
                      : "bg-white border-slate-200"
                  }`}
                >
                  <div className="flex justify-between items-center">
                    <div>
                      <div
                        className={`font-bold ${
                          estaCancelada ? "line-through text-slate-500" : "text-slate-800"
                        }`}
                      >
                        {c.proveedor_nombre}{" "}
                        <span className="text-[10px] font-semibold text-slate-500">
                          ({c.tipo_movimiento})
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.folio} - {c.fecha} - {c.usuario_nombre} - {c.metodo_pago}
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        className={`font-bold ${
                          estaCancelada ? "line-through text-slate-400" : "text-slate-900"
                        }`}
                      >
                        ${Number(c.total).toFixed(2)}
                      </div>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          estaCancelada
                            ? "bg-rose-100 text-rose-800"
                            : c.estado_pago === "PAGADA"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {estaCancelada ? "CANCELADA" : c.estado_pago}
                      </span>
                    </div>
                  </div>

                  {estaCancelada ? (
                    <div className="text-[11px] text-rose-700 bg-rose-100/70 border border-rose-200 px-2 py-1 rounded">
                      <b>Razon de cancelacion:</b>{" "}
                      {c.razon_cancelacion || "Sin razon especificada"}
                      {c.fecha_cancelacion ? ` (${c.fecha_cancelacion})` : ""}
                    </div>
                  ) : (
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setItemParaCancelar({ tipo: "compra", item: c });
                          setRazonCancelacion("");
                        }}
                        className="text-[11px] text-rose-600 hover:underline font-semibold"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {ultimaCompra && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl">
            <h3 className="font-bold text-lg text-emerald-800">Registro Guardado</h3>
            <p className="text-sm text-slate-600">
              Folio: <b>{ultimaCompra.compra.folio}</b> ({ultimaCompra.compra.tipo_movimiento})
              <br />
              Responsable: <b>{ultimaCompra.compra.usuario_nombre}</b>
              <br />
              Total: <b>${Number(ultimaCompra.compra.total).toFixed(2)}</b>
            </p>

            <a
              href={construirEnlaceWhatsApp(
                ultimaCompra.compra,
                ultimaCompra.detalles,
                ultimaCompra.tel
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-full text-center bg-green-500 hover:bg-green-600 text-white font-bold py-3 rounded-xl text-sm shadow"
            >
              Enviar por WhatsApp
            </a>

            <button
              type="button"
              onClick={() => setUltimaCompra(null)}
              className="w-full text-center py-2 text-xs text-slate-500 font-semibold"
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
              El movimiento quedara registrado como <b>CANCELADA</b> con su razon. Despues podras crear uno nuevo si necesitas corregirlo.
            </p>
            <div>
              <label className="text-xs font-semibold text-slate-700">
                Razon de cancelacion (obligatoria)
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
                Confirmar Cancelacion
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}