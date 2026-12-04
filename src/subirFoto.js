import { supabase } from "./supabaseClient";

export async function subirFotoASupabase(blob, carpeta, nombreBase) {
  if (!blob) return null;

  const rutaArchivo = `${carpeta}/${nombreBase}-${Date.now()}.jpg`;

  const { error } = await supabase.storage
    .from("comprobantes")
    .upload(rutaArchivo, blob, {
      contentType: "image/jpeg",
      upsert: false
    });

  if (error) {
    throw new Error(`Error al subir foto: ${error.message}`);
  }

  const { data } = supabase.storage
    .from("comprobantes")
    .getPublicUrl(rutaArchivo);

  return data?.publicUrl || null;
}