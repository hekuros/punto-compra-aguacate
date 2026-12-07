import React, { useState, useEffect } from "react";
import { db, inicializarCatalogo, actualizarPrecioProducto } from "./db";
import {
  registrarOperacionAguacate,
  registrarGastoCajaChica,
  marcarFacturaRecibida,
  aprobarMovimientoRetroactivo,
  construirEnlaceWhatsApp
} from "./operaciones";
import { sincronizarConSupabase, exportarComprasCSVParaOdoo } from "./sync";

function generarUUID() {
  return crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function comprimirImagen(file, maxWidth = 1024, quality = 0.72) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            const finalBlob = blob || file;
            resolve({
              blob: finalBlob,
              previewUrl: URL.createObjectURL(finalBlob)
            });
          },
          "image/jpeg",
          quality
        );
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [usuarios, setUsuarios] = useState([]);
  const [usuarioActual, setUsuarioActual] = useState(null);
  
  const hoyISO = new Date().toISOString().slice(0, 10);

  const [tab, setTab] = useState("nueva"); // "nueva" | "gasto" | "historial"
  const [productos, setProductos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [historialCompras, setHistorialCompras] = useState([]);
  const [soloPendientesFactura, setSoloPendientesFactura] = useState(false);

  // Datos de compra
  const [proveedorNombre, setProveedorNombre] = useState("");
  const [telefonoWa, setTelefonoWa] = useState("");
  const [condicion, setCondicion] = useState("CONTADO");
  const [metodoPago, setMetodoPago] = useState("EFECTIVO"); // Efectivo por defecto
  const [fechaOperacion, setFechaOperacion] = useState(hoyISO);
  const [motivoRetroactivo, setMotivoRetroactivo] = useState("");
  const [requiereFactura, setRequiereFactura] = useState(false);

  // Kilos y precios de calibres + renglones adicionales
  const [kilosPorProducto, setKilosPorProducto] = useState({});
  const [preciosPorProducto, setPreciosPorProducto] = useState({});
  const [productosExtra, setProductosExtra] = useState([]); // [{ id, nombre, kilos, precio_kilo }]

  // Múltiples fotos / documentos adjuntos en el borrador actual
  const [tipoDocActual, setTipoDocActual] = useState("PRODUCTO");
  const [etiquetaDocActual, setEtiquetaDocActual] = useState("");
  const [fotosBorrador, setFotosBorrador] = useState([]); // [{ id, tipo_documento, etiqueta, blob, previewUrl }]

  // Estado de gasto de caja chica
  const [gastoProveedor, setGastoProveedor] = useState("");
  const [gastoCategoria, setGastoCategoria] = useState("COMBUSTIBLE");
  const [gastoDescripcion, setGastoDescripcion] = useState("");
  const [gastoMonto, setGastoMonto] = useState("");
  const [gastoMetodoPago, setGastoMetodoPago] = useState("EFECTIVO");
  const [gastoFecha, setGastoFecha] = useState(hoyISO);
  const [gastoMotivoRetro, setGastoMotivoRetro] = useState("");
  const [gastoRequiereFactura, setGastoRequiereFactura] = useState(false);

  const [syncStatus, setSyncStatus] = useState({ syncing: false, msg: "" });
  const [ultimaCompra, setUltimaCompra] = useState(null);

  useEffect(() => {
    cargarDatos();
  }, []);

  async function cargarDatos() {
    await inicializarCatalogo();
    
	const listaUsuarios = await db.usuarios.toArray();
	const activos = listaUsuarios.filter((u) => u.activo !== false);
	setUsuarios(activos);

	if (!usuarioActual && activos.length > 0) {
		setUsuarioActual(activos[0]);
	}
	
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
    setProveedores(provs);

    const todas = await db.compras.toArray();
    const ordenadas = todas.sort((a, b) =>
      (b.fecha_captura || b.updated_at || b.fecha || "").localeCompare(
        a.fecha_captura || a.updated_at || a.fecha || ""
      )
    );
    setHistorialCompras(ordenadas.slice(0, 40));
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

  async function handleAgregarFoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    const comprimida = await comprimirImagen(file);
    setFotosBorrador((prev) => [
      ...prev,
      {
        id: generarUUID(),
        tipo_documento: tipoDocActual,
        etiqueta: etiquetaDocActual.trim(),
        blob: comprimida.blob,
        previewUrl: comprimida.previewUrl
      }
    ]);
    setEtiquetaDocActual("");
    e.target.value = "";
  }

  function quitarFotoBorrador(id) {
    setFotosBorrador((prev) => prev.filter((f) => f.id !== id));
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
      alert("Escribe el nombre del proveedor.");
      return;
    }

	const { compra, detalles } = await registrarOperacionAguacate({
	  usuario: usuarioActual,
	  proveedorNombre,
	  condicion,
	  metodoPago,
	  renglonesEntrada: [...renglonesBase, ...renglonesAdicionales],
	  fechaOperacion,
	  motivoRetroactivo,
	  requiereFactura
	});

    const renglonesBase = productos.map((p) => ({
      producto_id: p.id,
      producto: p.nombre,
      kilos: Number(kilosPorProducto[p.id]) || 0,
      precio_kilo: Number(preciosPorProducto[p.id]) || 0
    }));

    const renglonesAdicionales = productosExtra
      .filter((item) => String(item.nombre || "").trim() && (Number(item.kilos) || 0) > 0)
      .map((item) => ({
        producto_id: `extra-${item.id}`,
        producto: String(item.nombre).trim(),
        kilos: Number(item.kilos) || 0,
        precio_kilo: Number(item.precio_kilo) || 0
      }));

    try {
      const { compra, detalles } = await registrarOperacionAguacate({
        proveedorNombre,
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
    
	const gasto = await registrarGastoCajaChica({
	  usuario: usuarioActual,
	  proveedorNombre: gastoProveedor,
	  categoria: gastoCategoria,
	  descripcion: gastoDescripcion,
	  monto: Number(gastoMonto) || 0,
	  metodoPago: gastoMetodoPago,
	  fechaOperacion: gastoFecha,
	  motivoRetroactivo: gastoMotivoRetro,
	  requiereFactura: gastoRequiereFactura
	});
	
	e.preventDefault();
    try {
      const gasto = await registrarGastoCajaChica({
        proveedorNombre: gastoProveedor,
        categoria: gastoCategoria,
        descripcion: gastoDescripcion,
        monto: Number(gastoMonto) || 0,
        metodoPago: gastoMetodoPago,
        fechaOperacion: gastoFecha,
        motivoRetroactivo: gastoMotivoRetro,
        requiereFactura: gastoRequiereFactura
      });

      await guardarFotosDeReferencia(gasto.id, "GASTO_CAJA_CHICA", gasto.fecha);

      setGastoProveedor("");
      setGastoDescripcion("");
      setGastoMonto("");
      setGastoFecha(hoyISO);
      setGastoMotivoRetro("");
      setGastoRequiereFactura(false);
      setFotosBorrador([]);
      alert("Gasto registrado correctamente.");
      await cargarDatos();
    } catch (err) {
      alert(err.message);
    }
  }

  async function handleMarcarFactura(compraId) {
    const folio = prompt("Ingresa el folio o número de la factura recibida (opcional):") ?? "";
    await marcarFacturaRecibida("compra", compraId, folio);
    await cargarDatos();
  }
  
  async function handleAprobarRetroactivo(tablaNombre, id) {
  await aprobarMovimientoRetroactivo(tablaNombre, id);
  await cargarDatos();
}

  async function handleSincronizar() {
    setSyncStatus({ syncing: true, msg: "Sincronizando con Supabase..." });
    try {
      const res = await sincronizarConSupabase();
      setSyncStatus({
        syncing: false,
        msg: res.msg || `Sincronizados ${res.syncedCount} registros.`
      });
      await cargarDatos();
    } catch (err) {
      setSyncStatus({ syncing: false, msg: `Error: ${err.message}` });
    }
  }

  const comprasVisibles = soloPendientesFactura
    ? historialCompras.filter((c) => c.estado_factura === "PENDIENTE_FACTURA")
    : historialCompras;

  const esCompraRetroactiva = fechaOperacion && fechaOperacion < hoyISO;
  const esGastoRetroactivo = gastoFecha && gastoFecha < hoyISO;

  return (
    <div className="max-w-md mx-auto min-h-screen bg-slate-100 flex flex-col font-sans pb-16">
      <header className="bg-emerald-700 text-white p-4 sticky top-0 z-10 shadow">
        <div className="flex justify-between items-center gap-2">
          <h1 className="text-lg font-bold">Acopio de Aguacate</h1>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={exportarComprasCSVParaOdoo}
              className="text-xs bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1.5 rounded-full border border-emerald-300 font-semibold"
            >
              CSV Odoo
            </button>
            <button
              type="button"
              onClick={handleSincronizar}
              disabled={syncStatus.syncing}
              className="text-xs bg-emerald-800 hover:bg-emerald-900 px-3 py-1.5 rounded-full border border-emerald-500 font-semibold"
            >
              {syncStatus.syncing ? "Subiendo..." : "Sync"}
            </button>
          </div>
        </div>
		
		<header className="bg-emerald-700 text-white p-4 sticky top-0 z-10 shadow">
        <div className="flex justify-between items-center gap-2">
          <h1 className="text-lg font-bold">Acopio de Aguacate</h1>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportarCSV}
              className="text-xs bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1.5 rounded-full border border-emerald-300 font-semibold"
            >
              CSV Odoo
            </button>
            <button
              type="button"
              onClick={handleSincronizar}
              disabled={syncStatus.syncing}
              className="text-xs bg-emerald-800 hover:bg-emerald-900 px-3 py-1.5 rounded-full border border-emerald-500 font-semibold"
            >
              {syncStatus.syncing ? "Subiendo..." : "Sincronizar"}
            </button>
          </div>
        </div>

        {/* --- AQUÍ VA EL SELECTOR DE RESPONSABLE --- */}
        <div className="flex items-center justify-between mt-2 pt-2 border-t border-emerald-600/50 text-xs">
          <span className="text-emerald-100 font-medium">Responsable:</span>
          <select
            value={usuarioActual?.id || ""}
            onChange={(e) => {
              const u = usuarios.find((item) => item.id === e.target.value);
              setUsuarioActual(u || null);
            }}
            className="bg-emerald-800 text-white font-semibold rounded px-2 py-1 text-xs border border-emerald-500 outline-none"
          >
            {usuarios.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nombre}
              </option>
            ))}
          </select>
        </div>

        {syncStatus.msg && (
          <p className="text-xs text-emerald-100 mt-1">{syncStatus.msg}</p>
        )}
      </header>
		
        {syncStatus.msg && (
          <p className="text-xs text-emerald-100 mt-1">{syncStatus.msg}</p>
        )}
      </header>

      <div className="flex bg-white border-b border-slate-200">
        <button
          type="button"
          onClick={() => setTab("nueva")}
          className={`flex-1 py-3 text-sm font-semibold border-b-2 ${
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
          className={`flex-1 py-3 text-sm font-semibold border-b-2 ${
            tab === "gasto"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          + Caja Chica
        </button>
        <button
          type="button"
          onClick={() => setTab("historial")}
          className={`flex-1 py-3 text-sm font-semibold border-b-2 ${
            tab === "historial"
              ? "border-emerald-600 text-emerald-700"
              : "border-transparent text-slate-500"
          }`}
        >
          Historial
        </button>
      </div>

      {tab === "nueva" && (
        <form onSubmit={handleGuardarCompra} className="p-4 space-y-4">
          <div className="bg-white p-3 rounded-xl shadow-sm border border-slate-200 space-y-3">
            <div>
              <label className="text-xs font-semibold text-slate-600">Proveedor</label>
              <input
                type="text"
                list="lista-proveedores"
                placeholder="Nombre del proveedor"
                value={proveedorNombre}
                onChange={(e) => setProveedorNombre(e.target.value)}
                className="w-full mt-1 p-2 text-base border border-slate-300 rounded-lg"
              />
              <datalist id="lista-proveedores">
                {proveedores.map((p) => (
                  <option key={p.id} value={p.nombre} />
                ))}
              </datalist>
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
                <label className="text-xs font-semibold text-slate-600">Condición</label>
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
                <label className="text-xs font-semibold text-slate-600">Método de Pago</label>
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

          {/* Calibres base */}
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
                        onChange={(e) =>
                          setKilosPorProducto((prev) => ({ ...prev, [prod.id]: e.target.value }))
                        }
                        className="w-full p-1.5 text-base bg-white border-2 border-emerald-500/60 rounded text-right font-bold text-emerald-900"
                      />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Renglones extra de productos */}
            {productosExtra.map((item) => (
              <div
                key={item.id}
                className="p-2.5 border border-emerald-200 rounded-lg bg-emerald-50/40 space-y-2"
              >
                <div className="flex justify-between items-center gap-2">
                  <input
                    type="text"
                    placeholder="Nombre del producto extra"
                    value={item.nombre}
                    onChange={(e) => actualizarRenglonExtra(item.id, "nombre", e.target.value)}
                    className="flex-1 p-1.5 text-sm bg-white border border-slate-300 rounded font-semibold"
                  />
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
                    <span className="text-[10px] text-slate-500">Precio/kg ($)</span>
                    <input
                      type="number"
                      step="0.5"
                      placeholder="0.00"
                      value={item.precio_kilo}
                      onChange={(e) =>
                        actualizarRenglonExtra(item.id, "precio_kilo", e.target.value)
                      }
                      className="w-full p-1.5 text-sm bg-white border border-slate-300 rounded text-right"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-700">Kilos</span>
                    <input
                      type="number"
                      step="0.1"
                      placeholder="0.0"
                      value={item.kilos}
                      onChange={(e) => actualizarRenglonExtra(item.id, "kilos", e.target.value)}
                      className="w-full p-1.5 text-sm bg-white border border-emerald-400 rounded text-right font-bold"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Múltiples fotos y documentos */}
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
                <option value="RECIBO">Recibo de Compra</option>
                <option value="GARANTIA">Garantía</option>
                <option value="FACTURA">Factura</option>
                <option value="OTRO">Otro Documento</option>
              </select>

              <input
                type="text"
                placeholder="Etiqueta (ej. Caja 1, Recibo)"
                value={etiquetaDocActual}
                onChange={(e) => setEtiquetaDocActual(e.target.value)}
                className="p-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <label className="block w-full text-center bg-slate-100 hover:bg-slate-200 border border-dashed border-slate-400 text-slate-700 font-semibold py-2 rounded-lg text-xs cursor-pointer">
              + Tomar o seleccionar foto/documento
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleAgregarFoto}
                className="hidden"
              />
            </label>

            {fotosBorrador.length > 0 && (
              <div className="grid grid-cols-3 gap-2 pt-1">
                {fotosBorrador.map((f) => (
                  <div
                    key={f.id}
                    className="border border-slate-200 rounded-lg p-1 bg-slate-50 flex flex-col gap-1"
                  >
                    <img
                      src={f.previewUrl}
                      alt={f.tipo_documento}
                      className="w-full h-16 object-cover rounded"
                    />
                    <div className="text-[10px] font-bold text-slate-700 truncate">
                      {f.tipo_documento}
                    </div>
                    {f.etiqueta && (
                      <div className="text-[10px] text-slate-500 truncate">{f.etiqueta}</div>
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
              Gasto de Caja Chica
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-600">Fecha</label>
                <input
                  type="date"
                  max={hoyISO}
                  value={gastoFecha}
                  onChange={(e) => setGastoFecha(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Monto ($)</label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="0.00"
                  value={gastoMonto}
                  onChange={(e) => setGastoMonto(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-bold"
                />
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
                <label className="text-xs font-semibold text-slate-600">Categoría</label>
                <select
                  value={gastoCategoria}
                  onChange={(e) => setGastoCategoria(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="COMBUSTIBLE">Combustible</option>
                  <option value="COMIDAS">Comidas</option>
                  <option value="REFACCIONES">Refacciones</option>
                  <option value="MANIOBRAS">Maniobras</option>
                  <option value="OTROS">Otros</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">Método de Pago</label>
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

            <input
              type="text"
              placeholder="Proveedor / establecimiento (opcional)"
              value={gastoProveedor}
              onChange={(e) => setGastoProveedor(e.target.value)}
              className="w-full p-2 text-sm border border-slate-300 rounded-lg"
            />

            <input
              type="text"
              placeholder="Descripción del gasto"
              value={gastoDescripcion}
              onChange={(e) => setGastoDescripcion(e.target.value)}
              className="w-full p-2 text-sm border border-slate-300 rounded-lg"
            />

            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={gastoRequiereFactura}
                onChange={(e) => setGastoRequiereFactura(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              <span>Requiere factura (pendiente de recibir)</span>
            </label>

            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl text-sm shadow"
            >
              Guardar Gasto
            </button>
          </div>
        </form>
      )}

      {tab === "historial" && (
        <div className="p-4 space-y-3">
          <div className="flex justify-between items-center">
            <span className="text-xs font-bold text-slate-500 uppercase">
              Compras Registradas
            </span>
            <button
              type="button"
              onClick={() => setSoloPendientesFactura((prev) => !prev)}
              className={`text-xs px-3 py-1 rounded-full font-bold border ${
                soloPendientesFactura
                  ? "bg-amber-500 text-white border-amber-600"
                  : "bg-white text-slate-700 border-slate-300"
              }`}
            >
              {soloPendientesFactura ? "Mostrando: Pendientes Factura" : "Filtrar Pendientes Factura"}
            </button>
          </div>

          {comprasVisibles.length === 0 ? (
            <div className="bg-white p-6 rounded-xl text-center text-slate-400 text-sm">
              No hay compras para mostrar.
            </div>
          ) : (
            comprasVisibles.map((c) => (
              <div
                key={c.id}
                className="bg-white p-3 rounded-xl border border-slate-200 space-y-2 text-sm"
              >
                <div className="flex justify-between items-start">
                  <div>
                    <div className="font-bold text-slate-800">{c.proveedor_nombre}</div>
                    <div className="text-xs text-slate-500">
                      {c.folio} • {c.fecha} • {c.metodo_pago}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-slate-900">${Number(c.total || 0).toFixed(2)}</div>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        c.cancelado
                          ? "bg-red-100 text-red-700"
                          : c.estado_pago === "PAGADA"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {c.cancelado ? "CANCELADA" : c.estado_pago}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 items-center">
                  {c.es_retroactivo && (
                    <span className="text-[10px] bg-slate-200 text-slate-700 px-2 py-0.5 rounded font-semibold">
                      Retroactiva: {c.motivo_retroactivo}
                    </span>
                  )}
                  {c.estado_factura === "PENDIENTE_FACTURA" && (
                    <button
                      type="button"
                      onClick={() => handleMarcarFactura(c.id)}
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
				  {c.estado_revision_admin === "PENDIENTE_REVISION_ADMIN" && (
					<div className="flex flex-wrap items-center gap-1.5 w-full pt-0.5">
					  <span className="text-[10px] bg-orange-100 text-orange-900 border border-orange-300 px-2 py-0.5 rounded font-bold">
					    Pendiente revisión admin
					  </span>
					  <button
						type="button"
						onClick={() => handleAprobarRetroactivo("compras", c.id)}
						className="text-[11px] bg-slate-800 hover:bg-slate-900 text-white px-2.5 py-1 rounded-lg font-bold"
					  >
						Marcar revisado (Admin)
					  </button>
					</div>
				  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {ultimaCompra && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-xl">
            <h3 className="font-bold text-lg text-emerald-800">¡Nota Guardada!</h3>
            <p className="text-sm text-slate-600">
              Folio: <b>{ultimaCompra.compra.folio}</b>
              <br />
              Fecha operación: <b>{ultimaCompra.compra.fecha}</b>
              <br />
              Total: <b>${Number(ultimaCompra.compra.total || 0).toFixed(2)}</b> (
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
    </div>
  );
}