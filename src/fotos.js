/**
 * Comprime una imagen (File de cámara o galería) en el navegador
 * para no saturar el teléfono ni consumir datos de más al sincronizar.
 */
export function comprimirImagen(file, maxAncho = 1024, calidad = 0.75) {
  return new Promise((resolve, reject) => {
    if (!file) {
      resolve(null);
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        let ancho = img.width;
        let alto = img.height;

        if (ancho > maxAncho) {
          alto = Math.round((alto * maxAncho) / ancho);
          ancho = maxAncho;
        }

        const canvas = document.createElement("canvas");
        canvas.width = ancho;
        canvas.height = alto;

        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, ancho, alto);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error("No se pudo comprimir la fotografía."));
              return;
            }
            resolve(blob);
          },
          "image/jpeg",
          calidad
        );
      };
      img.onerror = () => reject(new Error("No se pudo leer la imagen."));
      img.src = event.target.result;
    };
    reader.onerror = () => reject(new Error("Error al cargar el archivo de imagen."));
    reader.readAsDataURL(file);
  });
}