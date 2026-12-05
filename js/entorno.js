"use strict";
// Vista local: una copia abierta por HTTP, desde disco o en localhost usa el proyecto de prueba
// (emuladores) en lugar de Firebase. Es un script clásico para que también funcione al abrir
// los archivos con doble clic, donde el navegador bloquea los módulos.
window.stratumEntorno = Object.freeze({
  esVistaLocal: location.protocol !== "https:" ||
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ||
    location.hostname.endsWith(".localhost")
});
