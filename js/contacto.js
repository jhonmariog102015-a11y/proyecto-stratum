"use strict";
// Script clásico (no un módulo) para que el formulario también se pueda probar al abrir el archivo
// con doble clic; en ese caso el navegador bloquea los módulos y el botón se quedaba desactivado.
(() => {
  const form = document.getElementById("contactForm");
  const boton = document.getElementById("btnSubmitContact");
  if (window.stratumEntorno.esVistaLocal) {
    const aviso = document.getElementById("contact-delivery");
    aviso.setAttribute("role", "status");
    aviso.textContent = "Vista local. Puedes probar el formulario con datos ficticios.";
    boton.textContent = "Probar formulario";
    form.addEventListener("submit", event => {
      event.preventDefault();
      aviso.textContent = "Prueba completada. Los datos se validaron y permanecen en este navegador.";
    });
  } else {
    form.action = form.dataset.destino;
    form.method = "post";
    form.elements.namedItem("_next").value = new URL("gracias", location.href).href;
  }
  boton.disabled = false;
})();
