import React, { useState, useEffect } from "react";
import { supabase } from "./supabaseClient";
import { exportarComprasCSVParaOdoo } from "./sync";

function generarId(prefijo) {
  return `${prefijo}-${
    crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()
  }`;
}

export default function AdminPanel({ onVolverApp }) {
  const hoyISO = new Date().toISOString().slice(0, 10);

  const [flujoEfectivo, setFlujoEfectivo] = useState([]);
		const [filtroTipoFlujo, setFiltroTipoFlujo] = useState("TODOS");
		const [filtroOrigenFlujo, setFiltroOrigenFlujo] = useState("TODOS");
		const [filtroUsuarioFlujo, setFiltroUsuarioFlujo] = useState("TODOS");
		const [fechaDesdeFlujo, setFechaDesdeFlujo] = useState("");
		const [fechaHastaFlujo, setFechaHastaFlujo] = useState("");
		
		const [autenticadoAdmin, setAutenticadoAdmin] = useState(false);
  const [adminUser, setAdminUser] = useState(null);
  const [pinAdmin, setPinAdmin] = useState("");
  const [errorLogin, setErrorLogin] = useState("");

  const [seccion, setSeccion] = useState("usuarios");
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState("");

  // Datos desde Supabase
  const [usuarios, setUsuarios] = useState([]);
  const [dispositivos, setDispositivos] = useState([]);
  const [comandos, setComandos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [fusiones, setFusiones] = useState([]);

  // Formulario nuevo usuario
  const [nuevoNombre, setNuevoNombre] = useState("");
  const [nuevoPin, setNuevoPin] = useState("");
  const [nuevoRol, setNuevoRol] = useState("comprador");
  const [nuevoSupervisorId, setNuevoSupervisorId] = useState("");

  // Formulario nuevo dispositivo manual (ej. teléfono personal pre-autorizado)
  const [nuevoDevId, setNuevoDevId] = useState("");
  const [nuevoDevTipo, setNuevoDevTipo] = useState("PERSONAL");
  const [nuevoDevUsuarioId, setNuevoDevUsuarioId] = useState("");

  // Formulario comando de purga
  const [purgaFechaCorte, setPurgaFechaCorte] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [purgaUsuarioId, setPurgaUsuarioId] = useState("");
  const [purgaDispositivoId, setPurgaDispositivoId] = useState("");

  // Formulario fusión de proveedores en Supabase
  const [provOrigenId, setProvOrigenId] = useState("");
  const [provDestinoId, setProvDestinoId] = useState("");

  async function handleLoginAdmin(e) {
    e.preventDefault();
    setErrorLogin("");
    const pinLimpio = pinAdmin.trim();
    if (!pinLimpio) {
      setErrorLogin("Ingresa el PIN de administrador.");
      return;
    }

    const { data, error } = await supabase
      .from("usuarios")
      .select("*")
      .eq("rol", "admin")
      .eq("activo", true)
      .eq("pin", pinLimpio)
      .limit(1);

    if (error) {
      setErrorLogin(`Error al validar con Supabase: ${error.message}`);
      return;
    }

    const adminEncontrado = Array.isArray(data) && data.length > 0 ? data[0] : null;

    // Respaldo inicial si aún no se ha sembrado la tabla usuarios en Supabase
    if (!adminEncontrado) {
      const { count } = await supabase
        .from("usuarios")
        .select("*", { count: "exact", head: true });
      if ((count || 0) === 0 && pinLimpio === "9999") {
        setAdminUser({ id: "usr-admin", nombre: "Administrador (Inicial)", rol: "admin" });
        setAutenticadoAdmin(true);
        setPinAdmin("");
        return;
      }
      setErrorLogin("PIN inválido o usuario sin permisos de administrador.");
      return;
    }

    setAdminUser(adminEncontrado);
    setAutenticadoAdmin(true);
    setPinAdmin("");
  }

  useEffect(() => {
    if (autenticadoAdmin) {
      cargarTodoSupabase();
    }
  }, [autenticadoAdmin]);

  async function cargarTodoSupabase() {
    setCargando(true);
    setMensaje("");
    try {
      const [resUsr, resDev, resCmd, resProv, resFus, resFlujo] = await Promise.all([
								supabase.from("usuarios").select("*").order("nombre"),
								supabase
										.from("dispositivos_registrados")
										.select("*")
										.order("updated_at", { ascending: false }),
								supabase
										.from("comandos_dispositivo")
										.select("*")
										.order("created_at", { ascending: false }),
								supabase.from("proveedores").select("*").order("nombre"),
								supabase
										.from("fusiones_proveedores")
										.select("*")
										.order("created_at", { ascending: false })
										.limit(20),
								supabase
										.from("flujo_efectivo")
										.select("*")
										.order("fecha", { ascending: false })
										.limit(200)
						]);

						if (resUsr.error) throw resUsr.error;
						if (resDev.error) throw resDev.error;
						if (resCmd.error) throw resCmd.error;
						if (resProv.error) throw resProv.error;
						if (resFlujo.error) throw resFlujo.error;

						setUsuarios(resUsr.data || []);
						setDispositivos(resDev.data || []);
						setComandos(resCmd.data || []);
						setProveedores(resProv.data || []);
						setFusiones(resFus.data || []);
						setFlujoEfectivo(resFlujo.data || []);
    } catch (err) {
      setMensaje(`Error al cargar datos: ${err.message}`);
    } finally {
      setCargando(false);
    }
  }

  async function handleExportarCSVOdoo() {
    try {
      await exportarComprasCSVParaOdoo();
      setMensaje("Archivo CSV para Odoo descargado correctamente.");
    } catch (err) {
      setMensaje(`Error al exportar CSV para Odoo: ${err.message}`);
    }
  }

  // --- ACCIONES USUARIOS Y SUPERVISORES ---
  async function handleCrearUsuario(e) {
    e.preventDefault();
    if (!nuevoNombre.trim() || !nuevoPin.trim()) {
      alert("Nombre y PIN son obligatorios.");
      return;
    }
    const payload = {
      id: generarId(nuevoRol === "supervisor" ? "usr-sup" : "usr"),
      nombre: nuevoNombre.trim(),
      pin: nuevoPin.trim(),
      rol: nuevoRol,
      supervisor_id: nuevoRol === "comprador" ? nuevoSupervisorId || null : null,
      activo: true,
      updated_at: new Date().toISOString()
    };

    const { error } = await supabase.from("usuarios").insert([payload]);
    if (error) {
      alert(`Error al crear usuario: ${error.message}`);
      return;
    }
    setNuevoNombre("");
    setNuevoPin("");
    setNuevoRol("comprador");
    setNuevoSupervisorId("");
    setMensaje(`Usuario "${payload.nombre}" creado en Supabase.`);
    await cargarTodoSupabase();
  }

  async function handleActualizarUsuario(usuarioId, cambios) {
    const { error } = await supabase
      .from("usuarios")
      .update({ ...cambios, updated_at: new Date().toISOString() })
      .eq("id", usuarioId);

    if (error) {
      alert(`Error al actualizar usuario: ${error.message}`);
      return;
    }
    setMensaje("Usuario actualizado.");
    await cargarTodoSupabase();
  }

  // --- ACCIONES DISPOSITIVOS ---
  async function handleRegistrarDispositivoManual(e) {
    e.preventDefault();
    const idLimpio = nuevoDevId.trim();
    if (!idLimpio) {
      alert("Escribe el ID del dispositivo (ej. dev-1 o dev-personal-01).");
      return;
    }
    const usrObj = usuarios.find((u) => u.id === nuevoDevUsuarioId);
    const { error } = await supabase.from("dispositivos_registrados").upsert(
      [
        {
          dispositivo_id: idLimpio,
          tipo_dispositivo: nuevoDevTipo,
          autorizado: true,
          usuario_asignado_id: nuevoDevUsuarioId || null,
          ultimo_usuario_id: nuevoDevUsuarioId || null,
          ultimo_usuario_nombre: usrObj?.nombre || "",
          motivo_bloqueo: "",
          updated_at: new Date().toISOString()
        }
      ],
      { onConflict: "dispositivo_id" }
    );

    if (error) {
      alert(`Error al registrar dispositivo: ${error.message}`);
      return;
    }
    setNuevoDevId("");
    setNuevoDevUsuarioId("");
    setMensaje(`Dispositivo "${idLimpio}" registrado y autorizado.`);
    await cargarTodoSupabase();
  }

  async function handleToggleAutorizacionDispositivo(dev) {
    const nuevoEstado = dev.autorizado === false;
    let motivo = "";
    if (!nuevoEstado) {
      motivo =
        prompt(
          `Motivo de revocación para ${dev.dispositivo_id}:`,
          dev.motivo_bloqueo || "Acceso revocado por administración"
        ) ?? "";
    }

    const { error } = await supabase
      .from("dispositivos_registrados")
      .update({
        autorizado: nuevoEstado,
        motivo_bloqueo: nuevoEstado ? "" : motivo,
        updated_at: new Date().toISOString()
      })
      .eq("dispositivo_id", dev.dispositivo_id);

    if (error) {
      alert(`Error al actualizar dispositivo: ${error.message}`);
      return;
    }
    setMensaje(
      `Dispositivo ${dev.dispositivo_id} ${
        nuevoEstado ? "AUTORIZADO" : "REVOCADO"
      }.`
    );
    await cargarTodoSupabase();
  }

  async function handleCambiarTipoDispositivo(dispositivoId, tipo) {
    const { error } = await supabase
      .from("dispositivos_registrados")
      .update({ tipo_dispositivo: tipo, updated_at: new Date().toISOString() })
      .eq("dispositivo_id", dispositivoId);

    if (error) {
      alert(`Error: ${error.message}`);
      return;
    }
    await cargarTodoSupabase();
  }

  // --- ACCIONES COMANDOS DE PURGA ---
  async function handleCrearComandoPurga(e) {
    e.preventDefault();
    if (!purgaFechaCorte) return;
    if (
      !confirm(
        `¿Emitir comando remoto de purga para registros sincronizados anteriores a ${purgaFechaCorte}?`
      )
    ) {
      return;
    }

    const payload = {
      id: generarId("cmd"),
      tipo_comando: "PURGAR_SINCRONIZADOS_ANTES_DE",
      fecha_corte: purgaFechaCorte,
      usuario_id: purgaUsuarioId || null,
      dispositivo_id: purgaDispositivoId || null,
      activo: true,
      created_at: new Date().toISOString()
    };

    const { error } = await supabase
      .from("comandos_dispositivo")
      .insert([payload]);

    if (error) {
      alert(`Error al crear comando: ${error.message}`);
      return;
    }
    setMensaje("Comando de purga creado y activo.");
    await cargarTodoSupabase();
  }

  async function handleToggleComando(cmd) {
    const { error } = await supabase
      .from("comandos_dispositivo")
      .update({ activo: !cmd.activo })
      .eq("id", cmd.id);

    if (error) {
      alert(`Error: ${error.message}`);
      return;
    }
    await cargarTodoSupabase();
  }

  // --- ACCIONES FUSIÓN DE PROVEEDORES EN SUPABASE ---
  async function handleFusionarRemoto(e) {
    e.preventDefault();
    if (!provOrigenId || !provDestinoId || provOrigenId === provDestinoId) {
      alert("Selecciona proveedores origen y destino distintos.");
      return;
    }
    const origen = proveedores.find((p) => p.id === provOrigenId);
    const destino = proveedores.find((p) => p.id === provDestinoId);
    if (!origen || !destino) return;

    if (
      !confirm(
        `¿Fusionar "${origen.nombre}" dentro de "${destino.nombre}" directamente en Supabase?`
      )
    ) {
      return;
    }

    try {
      const ahoraISO = new Date().toISOString();
      await supabase
        .from("compras")
        .update({
          proveedor_id: destino.id,
          proveedor_nombre: destino.nombre,
          updated_at: ahoraISO
        })
        .eq("proveedor_id", origen.id);

      await supabase
        .from("pagos_abonos")
        .update({ proveedor_id: destino.id, updated_at: ahoraISO })
        .eq("proveedor_id", origen.id);

      await supabase
        .from("movimientos_proveedor")
        .update({
          proveedor_id: destino.id,
          proveedor_nombre: destino.nombre,
          updated_at: ahoraISO
        })
        .eq("proveedor_id", origen.id);

      await supabase
        .from("proveedores")
        .update({
          saldo_pendiente:
            Number(destino.saldo_pendiente || 0) +
            Number(origen.saldo_pendiente || 0),
          saldo_a_favor:
            Number(destino.saldo_a_favor || 0) +
            Number(origen.saldo_a_favor || 0),
          updated_at: ahoraISO
        })
        .eq("id", destino.id);

      await supabase
        .from("proveedores")
        .update({
          activo: false,
          fusionado_en_id: destino.id,
          saldo_pendiente: 0,
          saldo_a_favor: 0,
          updated_at: ahoraISO
        })
        .eq("id", origen.id);

      await supabase.from("fusiones_proveedores").insert([
        {
          id: generarId("fus"),
          proveedor_origen_id: origen.id,
          proveedor_origen_nombre: origen.nombre,
          proveedor_destino_id: destino.id,
          proveedor_destino_nombre: destino.nombre,
          ejecutado_por: adminUser?.nombre || "Admin Web",
          created_at: ahoraISO
        }
      ]);

      setProvOrigenId("");
      setProvDestinoId("");
      setMensaje(`"${origen.nombre}" fusionado en "${destino.nombre}".`);
      await cargarTodoSupabase();
    } catch (err) {
      alert(`Error en fusión: ${err.message}`);
    }
  }

  if (!autenticadoAdmin) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4 font-sans">
        <form
          onSubmit={handleLoginAdmin}
          className="bg-white max-w-sm w-full rounded-2xl shadow-2xl p-6 space-y-4"
        >
          <div className="text-center space-y-1">
            <span className="text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-slate-800 text-white">
              Consola Central (D0)
            </span>
            <h1 className="text-xl font-extrabold text-slate-900 pt-2">
              Administración de Acopio
            </h1>
            <p className="text-xs text-slate-500">
              Gestión remota de supervisores, compradores, dispositivos y purgas en Supabase.
            </p>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700">
              PIN de Administrador
            </label>
            <input
              type="password"
              inputMode="numeric"
              placeholder="••••"
              value={pinAdmin}
              onChange={(e) => setPinAdmin(e.target.value)}
              className="w-full mt-1 p-3 text-center tracking-widest text-lg font-bold border border-slate-300 rounded-xl"
            />
          </div>

          {errorLogin && (
            <p className="text-xs text-red-600 font-semibold text-center">
              {errorLogin}
            </p>
          )}

          <button
            type="submit"
            className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3 rounded-xl text-sm"
          >
            Acceder al Panel
          </button>

          {onVolverApp && (
            <button
              type="button"
              onClick={onVolverApp}
              className="w-full text-xs text-slate-500 hover:text-slate-800 font-semibold py-1"
            >
              ← Volver a la App de Campo
            </button>
          )}
        </form>
      </div>
    );
  }

  const supervisores = usuarios.filter(
    (u) => u.rol === "supervisor" && u.activo !== false
  );
  const proveedoresActivos = proveedores.filter((p) => p.activo !== false);

  return (
    <div className="min-h-screen bg-slate-100 font-sans pb-16">
      <header className="bg-slate-900 text-white px-6 py-4 shadow">
        <div className="max-w-6xl mx-auto flex flex-wrap justify-between items-center gap-3">
          <div>
            <h1 className="text-lg font-extrabold">
              Administración Central — Acopio de Aguacate
            </h1>
            <p className="text-xs text-slate-300">
              Conectado directamente a Supabase • Sesión: {adminUser?.nombre}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportarCSVOdoo}
              className="text-xs bg-amber-600 hover:bg-amber-500 text-white px-3 py-2 rounded-lg font-bold"
            >
              CSV Odoo
            </button>
            <button
              type="button"
              onClick={cargarTodoSupabase}
              disabled={cargando}
              className="text-xs bg-slate-700 hover:bg-slate-600 px-3 py-2 rounded-lg font-semibold"
            >
              {cargando ? "Actualizando..." : "Recargar datos"}
            </button>
            {onVolverApp && (
              <button
                type="button"
                onClick={onVolverApp}
                className="text-xs bg-emerald-600 hover:bg-emerald-500 px-3 py-2 rounded-lg font-bold"
              >
                Ir a App Campo
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto flex overflow-x-auto text-xs font-bold">
          {[
            { id: "usuarios", label: `Usuarios y Supervisores (${usuarios.length})` },
												{ id: "dispositivos", label: `Dispositivos (${dispositivos.length})` },
												{ id: "comandos", label: `Purgas Remotas (${comandos.length})` },
												{ id: "proveedores", label: `Fusión Proveedores (${proveedoresActivos.length})` },
												{ id: "flujo", label: `Flujo Caja (${flujoEfectivo.length})` }
          ].map((tabItem) => (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setSeccion(tabItem.id)}
              className={`px-5 py-3.5 border-b-2 whitespace-nowrap ${
                seccion === tabItem.id
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              {tabItem.label}
            </button>
          ))}
        </div>
      </div>

      <main className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
        {mensaje && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-4 py-2.5 rounded-xl text-xs font-bold">
            {mensaje}
          </div>
        )}

        {/* SECCIÓN 1: USUARIOS Y SUPERVISORES */}
        {seccion === "usuarios" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCrearUsuario}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                + Alta de Usuario
              </h2>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Nombre completo
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. Juan Pérez (Supervisor)"
                  value={nuevoNombre}
                  onChange={(e) => setNuevoNombre(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-semibold text-slate-600">
                    PIN (4-8 dígitos)
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={8}
                    placeholder="1234"
                    value={nuevoPin}
                    onChange={(e) => setNuevoPin(e.target.value)}
                    className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600">
                    Rol
                  </label>
                  <select
                    value={nuevoRol}
                    onChange={(e) => setNuevoRol(e.target.value)}
                    className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                  >
                    <option value="comprador">Comprador</option>
                    <option value="supervisor">Supervisor</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>

              {nuevoRol === "comprador" && (
                <div>
                  <label className="text-xs font-semibold text-slate-600">
                    Supervisor asignado
                  </label>
                  <select
                    value={nuevoSupervisorId}
                    onChange={(e) => setNuevoSupervisorId(e.target.value)}
                    className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                  >
                    <option value="">-- Sin supervisor asignado --</option>
                    {supervisores.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.nombre} ({sup.id})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="submit"
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs"
              >
                Guardar Usuario en Supabase
              </button>
            </form>

            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                  Plantilla de Usuarios y Asignación de Supervisores
                </h2>
                <p className="text-xs text-slate-500">
                  Asigna aquí qué supervisor supervisa a cada comprador. Los teléfonos descargan estos cambios al pulsar Sync.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                    <tr>
                      <th className="p-3">Usuario</th>
                      <th className="p-3">PIN</th>
                      <th className="p-3">Rol</th>
                      <th className="p-3">Supervisor Asignado</th>
                      <th className="p-3">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {usuarios.map((u) => (
                      <tr key={u.id} className={u.activo === false ? "bg-red-50/40" : ""}>
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{u.nombre}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{u.id}</div>
                        </td>
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() => {
                              const nuevo = prompt(`Nuevo PIN para ${u.nombre}:`, u.pin);
                              if (nuevo && nuevo.trim()) {
                                handleActualizarUsuario(u.id, { pin: nuevo.trim() });
                              }
                            }}
                            className="font-mono bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded border border-slate-300"
                          >
                            {u.pin} ✎
                          </button>
                        </td>
                        <td className="p-3">
                          <select
                            value={u.rol || "comprador"}
                            onChange={(e) =>
                              handleActualizarUsuario(u.id, {
                                rol: e.target.value,
                                supervisor_id:
                                  e.target.value === "comprador"
                                    ? u.supervisor_id
                                    : null
                              })
                            }
                            className="p-1.5 bg-white border border-slate-300 rounded font-semibold"
                          >
                            <option value="comprador">comprador</option>
                            <option value="supervisor">supervisor</option>
                            <option value="admin">admin</option>
                          </select>
                        </td>
                        <td className="p-3">
                          {u.rol === "comprador" ? (
                            <select
                              value={u.supervisor_id || ""}
                              onChange={(e) =>
                                handleActualizarUsuario(u.id, {
                                  supervisor_id: e.target.value || null
                                })
                              }
                              className="p-1.5 bg-white border border-slate-300 rounded font-semibold"
                            >
                              <option value="">-- Sin supervisor --</option>
                              {supervisores.map((sup) => (
                                <option key={sup.id} value={sup.id}>
                                  {sup.nombre}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() =>
                              handleActualizarUsuario(u.id, {
                                activo: u.activo === false
                              })
                            }
                            className={`px-2.5 py-1 rounded-full font-bold text-[11px] ${
                              u.activo !== false
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-red-100 text-red-700"
                            }`}
                          >
                            {u.activo !== false ? "Activo" : "Inactivo"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SECCIÓN 2: DISPOSITIVOS */}
        {seccion === "dispositivos" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleRegistrarDispositivoManual}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                + Pre-autorizar Dispositivo
              </h2>
              <p className="text-xs text-slate-500">
                Registra aquí los 4 equipos corporativos o teléfonos personales autorizados.
              </p>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  ID del Dispositivo
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. dev-1 o dev-personal-01"
                  value={nuevoDevId}
                  onChange={(e) => setNuevoDevId(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Tipo de Equipo
                </label>
                <select
                  value={nuevoDevTipo}
                  onChange={(e) => setNuevoDevTipo(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="CORPORATIVO">CORPORATIVO (Empresa)</option>
                  <option value="PERSONAL">PERSONAL (Teléfono usuario)</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Usuario asignado (opcional)
                </label>
                <select
                  value={nuevoDevUsuarioId}
                  onChange={(e) => setNuevoDevUsuarioId(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg"
                >
                  <option value="">-- Cualquier usuario activo --</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} ({u.rol})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs"
              >
                Registrar y Autorizar
              </button>
            </form>

            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                  Control Remoto de Dispositivos
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                    <tr>
                      <th className="p-3">Dispositivo</th>
                      <th className="p-3">Tipo</th>
                      <th className="p-3">Último Usuario / Sync</th>
                      <th className="p-3">Acceso Remoto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dispositivos.map((d) => {
                      const autorizado = d.autorizado !== false;
                      return (
                        <tr key={d.dispositivo_id} className={!autorizado ? "bg-red-50/50" : ""}>
                          <td className="p-3 font-mono font-bold text-slate-900">
                            {d.dispositivo_id}
                            {d.motivo_bloqueo && !autorizado && (
                              <div className="text-[10px] font-sans text-red-700 font-normal">
                                Motivo: {d.motivo_bloqueo}
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            <select
                              value={d.tipo_dispositivo || "CORPORATIVO"}
                              onChange={(e) =>
                                handleCambiarTipoDispositivo(d.dispositivo_id, e.target.value)
                              }
                              className="p-1 bg-white border border-slate-300 rounded font-semibold"
                            >
                              <option value="CORPORATIVO">CORPORATIVO</option>
                              <option value="PERSONAL">PERSONAL</option>
                            </select>
                          </td>
                          <td className="p-3">
                            <div className="font-semibold">
                              {d.ultimo_usuario_nombre || d.ultimo_usuario_id || "Sin sesión"}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {d.updated_at ? new Date(d.updated_at).toLocaleString() : ""}
                            </div>
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={() => handleToggleAutorizacionDispositivo(d)}
                              className={`px-3 py-1.5 rounded-lg font-bold text-[11px] ${
                                autorizado
                                  ? "bg-emerald-100 text-emerald-800 hover:bg-red-100 hover:text-red-800"
                                  : "bg-red-600 text-white hover:bg-emerald-600"
                              }`}
                            >
                              {autorizado ? "Autorizado (Revocar)" : "BLOQUEADO (Reactivar)"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SECCIÓN 3: COMANDOS DE PURGA REMOTA */}
        {seccion === "comandos" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleCrearComandoPurga}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                + Emitir Orden de Purga Remota
              </h2>
              <p className="text-xs text-slate-500">
                Los dispositivos borrarán localmente solo registros cerrados y ya sincronizados (synced = true) anteriores a la fecha de corte.
              </p>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Fecha de corte (borrar anteriores a)
                </label>
                <input
                  type="date"
                  max={hoyISO}
                  required
                  value={purgaFechaCorte}
                  onChange={(e) => setPurgaFechaCorte(e.target.value)}
                  className="w-full mt-1 p-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Limitar a Usuario (opcional)
                </label>
                <select
                  value={purgaUsuarioId}
                  onChange={(e) => setPurgaUsuarioId(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg"
                >
                  <option value="">-- Todos los usuarios --</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nombre} ({u.id})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Limitar a Dispositivo (opcional)
                </label>
                <select
                  value={purgaDispositivoId}
                  onChange={(e) => setPurgaDispositivoId(e.target.value)}
                  className="w-full mt-1 p-2 text-sm bg-slate-50 border border-slate-300 rounded-lg"
                >
                  <option value="">-- Todos los dispositivos --</option>
                  {dispositivos.map((d) => (
                    <option key={d.dispositivo_id} value={d.dispositivo_id}>
                      {d.dispositivo_id}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold py-2.5 rounded-xl text-xs"
              >
                Activar Comando de Purga
              </button>
            </form>

            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                  Historial de Comandos Remotos
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                    <tr>
                      <th className="p-3">Comando / Corte</th>
                      <th className="p-3">Alcance</th>
                      <th className="p-3">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {comandos.map((c) => (
                      <tr key={c.id}>
                        <td className="p-3">
                          <div className="font-bold">{c.tipo_comando}</div>
                          <div className="text-[11px] text-slate-500">
                            Corte: <b>{c.fecha_corte}</b> • ID: {c.id}
                          </div>
                        </td>
                        <td className="p-3">
                          <div>Usuario: {c.usuario_id || "Todos"}</div>
                          <div>Dispositivo: {c.dispositivo_id || "Todos"}</div>
                        </td>
                        <td className="p-3">
                          <button
                            type="button"
                            onClick={() => handleToggleComando(c)}
                            className={`px-2.5 py-1 rounded-full font-bold text-[11px] ${
                              c.activo
                                ? "bg-amber-100 text-amber-900"
                                : "bg-slate-200 text-slate-600"
                            }`}
                          >
                            {c.activo ? "Activo (Desactivar)" : "Inactivo"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* SECCIÓN 4: FUSIÓN DE PROVEEDORES */}
        {seccion === "proveedores" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleFusionarRemoto}
              className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm space-y-3 h-fit"
            >
              <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                Fusionar Proveedores en Supabase
              </h2>
              <div>
                <label className="text-xs font-semibold text-slate-600">
                  Proveedor Origen (se desactivará)
                </label>
                <select
                  value={provOrigenId}
                  onChange={(e) => setProvOrigenId(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="">-- Seleccionar origen --</option>
                  {proveedoresActivos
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
                  Proveedor Destino (canónico)
                </label>
                <select
                  value={provDestinoId}
                  onChange={(e) => setProvDestinoId(e.target.value)}
                  className="w-full mt-1 p-2 text-xs bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                >
                  <option value="">-- Seleccionar destino --</option>
                  {proveedoresActivos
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
                className="w-full bg-amber-600 hover:bg-amber-700 text-white font-bold py-2.5 rounded-xl text-xs"
              >
                Ejecutar Fusión en Supabase
              </button>
            </form>

            <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200">
                <h2 className="text-sm font-extrabold text-slate-800 uppercase">
                  Historial de Fusiones ({fusiones.length})
                </h2>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {fusiones.length === 0 ? (
                  <p className="p-4 text-slate-400">No hay fusiones registradas.</p>
                ) : (
                  fusiones.map((f) => (
                    <div key={f.id} className="p-3 flex justify-between items-center">
                      <div>
                        <span className="font-bold text-red-700">
                          {f.proveedor_origen_nombre || f.proveedor_origen_id}
                        </span>{" "}
                        →{" "}
                        <span className="font-bold text-emerald-700">
                          {f.proveedor_destino_nombre || f.proveedor_destino_id}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {f.ejecutado_por} • {new Date(f.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
								{seccion === "flujo" && (() => {
									const filtrados = flujoEfectivo.filter((m) => {
											if (filtroTipoFlujo !== "TODOS" && m.tipo !== filtroTipoFlujo) return false;
											if (
													filtroOrigenFlujo !== "TODOS" &&
													(m.origen_tipo || "") !== filtroOrigenFlujo
											) {
													return false;
											}
											if (filtroUsuarioFlujo !== "TODOS" && m.usuario_id !== filtroUsuarioFlujo) {
													return false;
											}
											if (fechaDesdeFlujo && (m.fecha || "") < fechaDesdeFlujo) return false;
											if (fechaHastaFlujo && (m.fecha || "") > fechaHastaFlujo) return false;
											return true;
									});

									const totalPdv = filtrados
											.filter((m) => m.tipo === "RETIRO_PDV")
											.reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

									const totalCajaGeneral = filtrados
											.filter((m) => m.tipo === "RECEPCION_CAJA_GENERAL")
											.reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

									return (
											<div className="space-y-4">
													<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
															<div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
																	<div className="text-[11px] font-bold text-slate-500 uppercase">
																			Total Retiros PDV (filtro)
																	</div>
																	<div className="text-lg font-extrabold text-emerald-700 mt-1">
																			${totalPdv.toFixed(2)}
																	</div>
															</div>
															<div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
																	<div className="text-[11px] font-bold text-slate-500 uppercase">
																			Total Caja General (filtro)
																	</div>
																	<div className="text-lg font-extrabold text-slate-900 mt-1">
																			${totalCajaGeneral.toFixed(2)}
																	</div>
															</div>
															<div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
																	<div className="text-[11px] font-bold text-slate-500 uppercase">
																			Movimientos mostrados
																	</div>
																	<div className="text-lg font-extrabold text-blue-700 mt-1">
																			{filtrados.length}
																	</div>
															</div>
													</div>

													<div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
															<div>
																	<label className="font-semibold text-slate-600 block mb-1">Tipo</label>
																	<select
																			value={filtroTipoFlujo}
																			onChange={(e) => setFiltroTipoFlujo(e.target.value)}
																			className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
																	>
																			<option value="TODOS">Todos los tipos</option>
																			<option value="RETIRO_PDV">RETIRO_PDV</option>
																			<option value="RECEPCION_CAJA_GENERAL">RECEPCION_CAJA_GENERAL</option>
																			<option value="TRASPASO_ENVIADO">TRASPASO_ENVIADO</option>
																			<option value="TRASPASO_RECIBIDO">TRASPASO_RECIBIDO</option>
																			<option value="DEVOLUCION_EXCEDENTE_EFECTIVO">
																					DEVOLUCION_EXCEDENTE_EFECTIVO
																			</option>
																	</select>
															</div>

															<div>
																	<label className="font-semibold text-slate-600 block mb-1">Origen</label>
																	<select
																			value={filtroOrigenFlujo}
																			onChange={(e) => setFiltroOrigenFlujo(e.target.value)}
																			className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
																	>
																			<option value="TODOS">Todos los orígenes</option>
																			<option value="PDV">PDV</option>
																			<option value="CAJA_GENERAL">CAJA_GENERAL</option>
																	</select>
															</div>

															<div>
																	<label className="font-semibold text-slate-600 block mb-1">Usuario</label>
																	<select
																			value={filtroUsuarioFlujo}
																			onChange={(e) => setFiltroUsuarioFlujo(e.target.value)}
																			className="w-full p-2 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
																	>
																			<option value="TODOS">Todos los usuarios</option>
																			{usuarios.map((u) => (
																					<option key={u.id} value={u.id}>
																							{u.nombre}
																					</option>
																			))}
																	</select>
															</div>

															<div>
																	<label className="font-semibold text-slate-600 block mb-1">Desde</label>
																	<input
																			type="date"
																			value={fechaDesdeFlujo}
																			onChange={(e) => setFechaDesdeFlujo(e.target.value)}
																			className="w-full p-2 border border-slate-300 rounded-lg"
																	/>
															</div>

															<div>
																	<label className="font-semibold text-slate-600 block mb-1">Hasta</label>
																	<input
																			type="date"
																			value={fechaHastaFlujo}
																			onChange={(e) => setFechaHastaFlujo(e.target.value)}
																			className="w-full p-2 border border-slate-300 rounded-lg"
																	/>
															</div>
													</div>

													<div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
															<div className="overflow-x-auto">
																	<table className="w-full text-left text-xs">
																			<thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
																					<tr>
																							<th className="p-3">Fecha</th>
																							<th className="p-3">Usuario</th>
																							<th className="p-3">Tipo / Origen</th>
																							<th className="p-3">Referencia / Motivo</th>
																							<th className="p-3 text-right">Monto</th>
																					</tr>
																			</thead>
																			<tbody className="divide-y divide-slate-100">
																					{filtrados.length === 0 ? (
																							<tr>
																									<td colSpan={5} className="p-4 text-center text-slate-400">
																											No hay movimientos de efectivo con los filtros actuales.
																									</td>
																							</tr>
																					) : (
																							filtrados.map((m) => (
																									<tr key={m.id}>
																											<td className="p-3 whitespace-nowrap">{m.fecha || "—"}</td>
																											<td className="p-3 font-semibold text-slate-800">
																													{m.usuario_nombre || m.usuario_id || "—"}
																											</td>
																											<td className="p-3">
																													<div className="font-bold text-slate-900">{m.tipo}</div>
																													<div className="text-[10px] text-slate-500">
																															{m.origen_tipo || "—"}
																															{m.traspaso_id ? ` • ${m.traspaso_id}` : ""}
																													</div>
																											</td>
																											<td className="p-3">
																													<div className="font-semibold text-slate-700">
																															{m.referencia_externa
																																	? `Ref: ${m.referencia_externa}`
																																	: m.concepto || "—"}
																													</div>
																													{m.motivo && (
																															<div className="text-[11px] text-slate-500">
																																	{m.motivo}
																															</div>
																													)}
																											</td>
																											<td className="p-3 text-right font-extrabold text-slate-900 whitespace-nowrap">
																													${Number(m.monto || 0).toFixed(2)}
																											</td>
																									</tr>
																							))
																					)}
																			</tbody>
																	</table>
															</div>
													</div>
											</div>
									);
							})()}
								
      </main>
    </div>
  );
}