import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const base = "http://127.0.0.1:5500";
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:19099");
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:18080");
const db = "http://" + process.env.FIRESTORE_EMULATOR_HOST + "/v1/projects/demo-stratum/databases/(default)/documents";
// Escritura directa en el emulador, sin reglas: simula otra pestaña o a otra persona.
const escribirComoPropietario = (path, fields, mask) => fetch(db + "/" + path
  + (mask ? "?" + mask.map(campo => "updateMask.fieldPaths=" + campo).join("&") : ""), {
  method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
  body: JSON.stringify({ fields })
}).then(response => assert.equal(response.status, 200, path));
const email = "editor@example.test";
const password = "Clave-local-de-prueba";
let browser;
let context;
let page;
const errors = [];
const unintended = [];

before(async () => {
  const auth = "http://" + process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const signup = await fetch(auth + "/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-stratum", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  assert.equal(signup.status, 200);
  const { localId } = await signup.json();
  const grant = await fetch(db + "/administradores/" + localId, {
    method: "PATCH", headers: { Authorization: "Bearer owner", "Content-Type": "application/json" },
    body: JSON.stringify({ fields: { rol: { stringValue: "editor" } } })
  });
  assert.equal(grant.status, 200);
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 } });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if ([base, auth, "http://" + process.env.FIRESTORE_EMULATOR_HOST].includes(url.origin)) return route.continue();
    if (!["fonts.googleapis.com", "fonts.gstatic.com", "www.google.com"].includes(url.hostname)) {
      unintended.push(url.origin);
    }
    return route.abort();
  });
  context.on("page", tab => tab.on("pageerror", error => errors.push(error.message)));
  page = await context.newPage();
  page.setDefaultTimeout(12000);
});

after(async () => {
  await browser?.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(unintended, []);
});

test("rutas públicas, vista móvil y escritorio, contacto local y teclado", async () => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/", "/servicios", "/nosotros", "/noticias", "/contacto", "/politica-privacidad", "/aviso-legal", "/gracias", "/admin_noticias", "/ruta-inexistente"]) {
      const response = await page.goto(base + path);
      assert.equal(response.status(), path === "/ruta-inexistente" ? 404 : 200, path);
      assert.equal(await page.locator("h1:visible").count(), 1, path);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path + " " + width);
      // Ninguna imagen se estira: el logo del panel se deformó al darle width/height sin width: auto.
      const deformadas = await page.evaluate(() => [...document.images].filter(img => {
        const caja = img.getBoundingClientRect();
        if (!img.naturalWidth || !caja.width || getComputedStyle(img).objectFit !== "fill") return false;
        return Math.abs(img.naturalWidth / img.naturalHeight / (caja.width / caja.height) - 1) > 0.04;
      }).map(img => img.getAttribute("src")));
      assert.deepEqual(deformadas, [], path + " " + width);
      if (path === "/admin_noticias") assert.match(response.headers()["cache-control"], /no-store/);
    }
  }
  // El menú marca la página actual, también cuando el sitio está en una subcarpeta (GitHub Pages).
  const actual = () => page.locator('.nav-menu-d6 a[aria-current="page"]').allTextContents();
  await page.goto(base + "/");
  assert.deepEqual((await actual()).map(texto => texto.trim()), ["INICIO"]);
  await page.route(base + "/sitio/**", async route => {
    const url = new URL(route.request().url());
    return route.fulfill({ response: await route.fetch({ url: base + (url.pathname.slice("/sitio".length) || "/") }) });
  });
  for (const [ruta, texto] of [["/sitio/", "INICIO"], ["/sitio/index.html", "INICIO"], ["/sitio/servicios.html", "SERVICIOS"]]) {
    await page.goto(base + ruta);
    assert.deepEqual((await actual()).map(t => t.trim()), [texto], ruta);
  }
  await page.unroute(base + "/sitio/**");
  await page.goto(base + "/contacto");
  await page.evaluate(() => localStorage.setItem("stratum_access_prefs", "null"));
  await page.reload();
  assert.equal(await page.locator(".btn-whatsapp-float, a.whatsapp-float").count(), 0);

  // Panel de accesibilidad: diálogo modal con el foco atrapado y devuelto al cerrar.
  await page.locator("#a11yBoton").click();
  const focused = () => page.evaluate(() => document.activeElement.dataset.herramienta || document.activeElement.id);
  assert.equal(await focused(), "a11yCerrar");
  assert.equal(await page.locator("main").evaluate(el => el.inert), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(), "a11yRestablecer");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(), "voz");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "a11yRestablecer");

  // Cada herramienta cambia la página y lo recuerda en las demás.
  const herramienta = id => page.locator(`[data-herramienta="${id}"]`);
  await herramienta("texto").click();
  assert.match(await herramienta("texto").textContent(), /115 %/);
  assert.equal(await herramienta("texto").getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "18.4px");
  await herramienta("alinear").click();
  await herramienta("filtro").click();
  await herramienta("filtro").click();
  await herramienta("filtro").click();
  await herramienta("filtro").click();
  assert.match(await herramienta("filtro").textContent(), /Escala de grises/);
  assert.match(await page.locator("main").evaluate(el => getComputedStyle(el).filter), /grayscale\(1\)/);
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#a11yBoton").evaluate(el => document.activeElement === el));
  assert.equal(await page.locator("main").evaluate(el => el.inert), false);
  await page.goto(base + "/servicios");
  assert.equal(await page.locator("p").first().evaluate(el => getComputedStyle(el).textAlign), "left");
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "18.4px");
  await page.locator("#a11yBoton").click();
  await page.locator("#a11yRestablecer").click();
  assert.equal(await page.evaluate(() => localStorage.getItem("stratum_access_prefs")), null);
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize), "16px");
  await page.keyboard.press("Escape");
  await page.goto(base + "/contacto");
  await page.locator("#btnSubmitContact").click();
  assert.equal(await page.locator("#contactForm").evaluate(form => form.checkValidity()), false);
  for (const [id, value] of Object.entries({ formNombre: "Demo", formTelefono: "1234567890",
    formEmail: "demo@example.test", formMotivo: "Prueba", formMensaje: "Mensaje de prueba" })) {
    await page.locator("#" + id).fill(value);
  }
  await page.locator("#formConsent").check();
  await page.locator("#btnSubmitContact").click();
  await page.getByText(/Prueba completada/).waitFor();
});

test("el editor publica, edita, retira, exporta y restaura con los permisos reales del emulador", async () => {
  await page.goto(base + "/admin_noticias");
  await page.locator("#loginEmail").fill(email);
  await page.locator("#loginPassword").fill(password);
  await page.locator("#btnLogin").click();
  const list = page.locator("#adminNewsList");
  await list.getByText(/No hay noticias/).waitFor();
  // En el móvil, las cuatro secciones del menú del panel se ven completas.
  await page.setViewportSize({ width: 320, height: 700 });
  for (const enlace of await page.locator(".adm-nav-link").all()) {
    const caja = await enlace.boundingBox();
    assert.ok(caja.x >= 0 && caja.x + caja.width <= 320, await enlace.textContent());
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // El menú lateral marca la sección visible, también la última de la página.
  for (const seccion of ["respaldos", "noticias", "resumen"]) {
    await page.locator(`a[data-seccion="${seccion}"]`).click();
    await page.locator(`a[data-seccion="${seccion}"][aria-current="true"]`).waitFor();
  }
  await page.locator("#newsTitle").fill("Noticia de prueba");
  await page.locator("#newsSummary").fill("Resumen para la vista local.");
  await page.locator("#btnPublish").click();
  await list.getByText("Noticia de prueba").waitFor();
  await list.locator(".btn-edit").click();
  await page.locator("#newsTitle").fill("Noticia editada");
  await page.locator("#btnPublish").click();
  await list.getByText("Noticia editada").waitFor();

  // Resumen, contadores, vista previa y búsqueda.
  await page.locator("#statPublicadas").getByText("1", { exact: true }).waitFor();
  await page.locator("#countRetiradas").getByText("0", { exact: true }).waitFor();
  await page.locator("#newsTitle").fill("Borrador sin guardar");
  assert.equal(await page.locator("#newsTitleCount").textContent(), "20/300");
  await page.locator("#newsPreview").getByText("Borrador sin guardar").waitFor();
  // La fecha nueva tiene el mismo formato que las ya publicadas («11 oct 2026»), sin viñeta suelta.
  assert.match(await page.locator("#newsPreview time").textContent(), /^\d{2} [a-z]{3,4}\.? \d{4}$/);
  assert.doesNotMatch(await page.locator("#newsPreview").textContent(), /•/);
  // Con cambios sin guardar, editar otra noticia pide confirmación y se puede cancelar.
  let dialogs = 0;
  page.once("dialog", dialog => { dialogs++; dialog.dismiss(); });
  await list.locator(".btn-edit").click();
  assert.equal(dialogs, 1);
  assert.equal(await page.locator("#newsTitle").inputValue(), "Borrador sin guardar");
  await page.locator("#newsTitle").fill("");
  await page.locator("#newsSearch").fill("inexistente");
  await list.getByText(/Ninguna noticia coincide/).waitFor();
  await page.locator("#newsSearch").fill("EDITADA");
  await list.getByText("Noticia editada").waitFor();
  await page.locator("#newsSearch").fill("");
  await page.locator("#newsCategoryFilter").selectOption("Corporativo");
  await list.getByText("Noticia editada").waitFor();
  await page.locator("#newsCategoryFilter").selectOption("");
  const verEnLaWeb = await list.getByRole("link", { name: "Ver en la web" }).getAttribute("href");
  const idEditada = decodeURIComponent(verEnLaWeb.split("#")[1]).slice("noticia-".length);

  // Volver a abrir la misma noticia con cambios sin guardar también pide confirmación.
  await list.locator(".btn-edit").click();
  await page.locator("#newsTitle").fill("Cambio sin guardar");
  page.once("dialog", dialog => { dialogs++; dialog.dismiss(); });
  await list.locator(".btn-edit").click();
  assert.equal(dialogs, 2);
  assert.equal(await page.locator("#newsTitle").inputValue(), "Cambio sin guardar");

  // Si la noticia cambió en otra pestaña, guardar no la sobrescribe y el texto sigue en el formulario.
  await escribirComoPropietario("noticias/" + idEditada,
    { fecha_actualizacion: { timestampValue: new Date().toISOString() } }, ["fecha_actualizacion"]);
  await page.locator("#btnPublish").click();
  await page.locator("#publishAlert").getByText(/cambió desde que la abriste/).waitFor();
  assert.equal(await page.locator("#newsTitle").inputValue(), "Cambio sin guardar");
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#btnCancelEdit").click();
  await list.getByText("Noticia editada").waitFor();

  // Una pestaña independiente empieza sin la sesión del editor.
  const visitor = await context.newPage();
  await visitor.goto(base + "/" + verEnLaWeb);
  await visitor.locator("#firebase-news-container").getByText("Noticia editada").waitFor();
  await visitor.locator(".featured.is-target").waitFor();
  await visitor.goto(base);
  await visitor.locator("#home-news-container").getByText("Noticia editada").waitFor();
  await page.bringToFront();
  await list.locator(".btn-delete").click();
  await list.getByRole("button", { name: "Cancelar" }).click();
  await list.getByRole("button", { name: "Retirar noticia" }).click();
  await list.getByRole("button", { name: "Sí, retirar" }).click();
  try {
    await list.getByText(/No hay noticias/).waitFor();
  } catch (error) {
    const state = await page.locator("#adminNewsList, #publishAlert, #loginAlert").allTextContents();
    throw new Error("Estado del panel tras el retiro: " + state.join(" | "), { cause: error });
  }
  await visitor.reload();
  await visitor.getByText(/No hay publicaciones recientes/).waitFor();
  await visitor.close();

  const downloading = page.waitForEvent("download");
  await page.locator("#btnExportBackup").click();
  const backup = JSON.parse(await readFile(await (await downloading).path(), "utf8"));
  assert.equal(backup.datos.length, 1);
  const record = backup.datos[0];
  assert.equal(record.titulo, "Noticia editada");
  assert.equal(record.activo, false);
  assert.ok(Number.isFinite(Date.parse(record.fecha_eliminacion)));
  assert.ok(Number.isFinite(Date.parse(record.fecha_actualizacion)));
  assert.ok(Number.isFinite(Date.parse(record.fecha_creacion)));
  const creada = record.fecha_creacion;
  record.activo = true;
  record.titulo = "Noticia restaurada";
  record.categoria = "Categoría anterior";
  // Sin fecha en el respaldo, la noticia conserva su fecha de creación.
  delete record.fecha_creacion;
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#backupFileInput").setInputFiles({
    name: "respaldo.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup))
  });
  await list.getByText("Noticia restaurada").waitFor();
  const reexporting = page.waitForEvent("download");
  await page.locator("#btnExportBackup").click();
  const again = JSON.parse(await readFile(await (await reexporting).path(), "utf8"));
  assert.equal(again.datos[0].fecha_creacion, creada);
  // Restaurada como publicada, ya no conserva la fecha en que se retiró.
  assert.equal(again.datos[0].fecha_eliminacion, undefined);

  // Una categoría que no está en la lista se conserva al editar.
  await list.locator(".btn-edit").click();
  assert.equal(await page.locator("#newsCategory").inputValue(), "Categoría anterior");
  await page.locator("#btnPublish").click();
  await page.locator("#publishAlert").getByText(/actualizada/).waitFor();
  assert.equal(await page.locator("#newsCategory").inputValue(), "Corporativo");
  await list.getByText("Categoría anterior").waitFor();

  // Una noticia retirada se puede volver a publicar desde la pestaña Retiradas.
  await list.getByRole("button", { name: "Retirar noticia" }).click();
  await list.getByRole("button", { name: "Sí, retirar" }).click();
  await list.getByText(/No hay noticias publicadas/).waitFor();
  await page.getByRole("button", { name: "Retiradas" }).click();
  await list.getByRole("button", { name: "Reactivar" }).click();
  await list.getByText(/No hay noticias retiradas/).waitFor();
  await page.getByRole("button", { name: "Publicadas" }).click();
  await list.getByText("Noticia restaurada").waitFor();

  // Un borrador no aparece en la web hasta que se publica.
  await page.locator("#navNuevaNoticia").click();
  await page.locator("#newsTitle").fill("Borrador interno");
  await page.locator("#btnSaveDraft").click();
  await list.getByText("Borrador interno").waitFor();
  await list.locator(".adm-badge").getByText("Borrador").waitFor();
  await page.locator("#statBorradores").getByText("1", { exact: true }).waitFor();
  const publico = await context.newPage();
  await publico.goto(base + "/noticias");
  await publico.locator("#firebase-news-container").getByText("Noticia restaurada").waitFor();
  assert.equal(await publico.getByText("Borrador interno").count(), 0);
  await page.bringToFront();
  // Reactivar un borrador retirado que no tiene resumen no lo publica: vuelve a Borradores.
  await list.getByRole("button", { name: "Retirar noticia" }).click();
  await list.getByRole("button", { name: "Sí, retirar" }).click();
  await list.getByText(/No hay borradores/).waitFor();
  await page.getByRole("button", { name: "Retiradas" }).click();
  await list.getByRole("button", { name: "Reactivar" }).click();
  await page.locator("#publishAlert").getByText(/falta el resumen/).waitFor();
  await list.locator(".adm-badge").getByText("Borrador").waitFor();
  assert.equal(await page.getByRole("button", { name: /^Borradores/ }).getAttribute("aria-pressed"), "true");
  await list.locator(".btn-edit").click();
  assert.equal(await page.locator("#btnPublish").textContent(), "Publicar");
  await page.locator("#newsSummary").fill("Resumen del borrador.");
  await page.locator("#btnPublish").click();
  await page.locator("#publishAlert").getByText(/publicada/).waitFor();
  await list.getByText("Borrador interno").waitFor();
  await page.locator("#statBorradores").getByText("0", { exact: true }).waitFor();
  await publico.reload();
  await publico.locator("#firebase-news-container").getByText("Borrador interno").waitFor();
  await publico.close();

  // Una noticia retirada se puede eliminar para siempre, con una segunda confirmación.
  const fila = list.locator(".adm-row", { hasText: "Borrador interno" });
  await fila.getByRole("button", { name: "Retirar noticia" }).click();
  await fila.getByRole("button", { name: "Sí, retirar" }).click();
  await list.locator(".adm-row", { hasText: "Borrador interno" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Retiradas" }).click();
  const retirada = list.locator(".adm-row", { hasText: "Borrador interno" });
  await retirada.getByRole("button", { name: "Eliminar definitivamente" }).click();
  await retirada.getByRole("button", { name: "Cancelar" }).click();
  await retirada.getByRole("button", { name: "Eliminar definitivamente" }).click();
  await retirada.getByRole("button", { name: "Sí, eliminar" }).click();
  await list.getByText(/No hay noticias retiradas/).waitFor();
  await page.locator("#publishAlert").getByText(/eliminada definitivamente/).waitFor();
  await page.getByRole("button", { name: "Publicadas" }).click();
  await list.getByText("Noticia restaurada").waitFor();

  await page.locator("#btnLogout").click();
  await page.locator("#loginEmail").waitFor();
  assert.equal(await list.locator(".adm-row").count(), 0);
});

test("las páginas declaran su CSP y el panel no se muestra dentro de un marco", async () => {
  for (const path of ["/", "/noticias", "/admin_noticias"]) {
    await page.goto(base + path);
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content"),
      /object-src 'none'/, path);
  }
  // Como en GitHub Pages, sin X-Frame-Options ni frame-ancestors, una página ajena intenta
  // mostrar el panel en un marco aislado.
  const ajena = await context.newPage();
  try {
    await ajena.route(base + "/admin_noticias", async route => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      delete headers["x-frame-options"];
      delete headers["content-security-policy"];
      return route.fulfill({ response, headers });
    });
    await ajena.setContent(`<iframe sandbox="allow-scripts allow-same-origin" src="${base}/admin_noticias"></iframe>`);
    await ajena.frameLocator("iframe").locator("#loginForm").waitFor({ state: "attached" });
    const marco = ajena.frames().find(frame => frame.url().startsWith(base));
    await marco.waitForFunction(() => document.readyState === "complete");
    assert.equal(await marco.evaluate(() => document.documentElement.hidden), true);
    assert.equal(await marco.locator("#btnLogin").isDisabled(), true);
    assert.equal(ajena.url(), "about:blank");
  } finally {
    await ajena.close();
  }
});

test("las noticias y el panel explican los fallos de conexión", async () => {
  await page.route("**/documents:runQuery", route => route.abort());
  await page.route("**/js/firebase_noticias.js*", route => route.abort());
  try {
    for (const path of ["/", "/noticias", "/admin_noticias"]) {
      await page.goto(base + path);
      await page.getByText(/recarga (la|esta) página/i).waitFor();
    }
    assert.ok(await page.locator("#btnLogin").isDisabled());
  } finally {
    await page.unroute("**/documents:runQuery");
    await page.unroute("**/js/firebase_noticias.js*");
  }
});

test("el formulario HTTPS envía los campos y vuelve a Gracias en su propio dominio", async () => {
  const origin = "https://stratum.example.test";
  const isolated = await browser.newContext();
  try {
    const config = JSON.parse(await readFile(new URL("../firebase.json", import.meta.url), "utf8"));
    const csp = config.hosting.headers[0].headers.find(header => header.key === "Content-Security-Policy").value;
    let submitted;
    await isolated.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        const response = await route.fetch({ url: base + url.pathname + url.search });
        return route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": csp } });
      }
      if (url.origin === "https://formsubmit.co") {
        assert.equal(route.request().method(), "POST");
        assert.equal(url.pathname, "/stratumgroupsas@gmail.com");
        submitted = new URLSearchParams(route.request().postData());
        return route.fulfill({ status: 303, headers: { location: origin + "/gracias" } });
      }
      return route.abort();
    });
    const tab = await isolated.newPage();
    await tab.goto(origin + "/contacto");
    const fields = { formNombre: "Demo", formTelefono: "1234567890", formEmail: "demo@example.test",
      formMotivo: "Recorrido HTTPS", formMensaje: "Prueba sin entrega externa" };
    for (const [id, value] of Object.entries(fields)) await tab.locator("#" + id).fill(value);
    await tab.locator("#formConsent").check();
    await tab.locator("#btnSubmitContact").click();
    await tab.waitForURL(origin + "/gracias");
    assert.equal(submitted.get("_next"), origin + "/gracias");
    assert.equal(submitted.get("email"), fields.formEmail);
    assert.equal(submitted.get("mensaje"), fields.formMensaje);
    assert.equal(submitted.get("consentimiento_datos"), "autorizado");
    assert.equal(await tab.evaluate(() => window.dataLayer.filter(args => args[1] === "generate_lead").length), 1);
    await tab.reload();
    assert.equal(await tab.evaluate(() => window.dataLayer.filter(args => args[1] === "generate_lead").length), 0);
  } finally {
    await isolated.close();
  }
});

test("«Ver en la web» encuentra una noticia que ya no está entre las 20 más recientes", async () => {
  const campos = (titulo, dia) => ({
    titulo: { stringValue: titulo }, resumen: { stringValue: "Resumen de " + titulo },
    categoria: { stringValue: "Corporativo" }, activo: { booleanValue: true },
    fecha_creacion: { timestampValue: new Date(Date.UTC(2020, 0, dia)).toISOString() }
  });
  const ids = ["antigua", ...Array.from({ length: 20 }, (_, i) => "reciente-" + i)];
  for (const [i, id] of ids.entries()) {
    await escribirComoPropietario("noticias/" + id, campos(id === "antigua" ? "Noticia antigua" : "Noticia " + id, i + 1));
  }
  try {
    await page.goto(base + "/noticias#noticia-antigua");
    await page.locator("#noticia-antigua.is-target").getByRole("heading", { name: "Noticia antigua" }).waitFor();
    // Cambiar solo el ancla no recarga la página; se pasa antes por otra.
    await page.goto(base + "/");
    await page.goto(base + "/noticias#noticia-inexistente");
    await page.locator("#firebase-news-container .featured").waitFor();
    assert.equal(await page.locator(".is-target").count(), 0);
  } finally {
    for (const id of ids) {
      await fetch(db + "/noticias/" + id, { method: "DELETE", headers: { Authorization: "Bearer owner" } });
    }
  }
});

test("las páginas funcionan al abrirlas con doble clic (file://)", async () => {
  const local = await browser.newContext();
  try {
    // Solo se permiten los archivos del proyecto y el emulador; lo demás (fuentes, mapa) se corta.
    await local.route(/^https?:/, route => new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue() : route.abort());
    const tab = await local.newPage();
    const fallos = [];
    tab.on("pageerror", error => fallos.push(error.message));
    await tab.goto(new URL("../noticias.html", import.meta.url).href);
    await tab.locator("#loading-msg").waitFor({ state: "detached" });
    await tab.goto(new URL("../contacto.html", import.meta.url).href);
    await tab.locator("#btnSubmitContact:enabled").getByText("Probar formulario").waitFor();
    assert.deepEqual(fallos, []);
  } finally {
    await local.close();
  }
});
