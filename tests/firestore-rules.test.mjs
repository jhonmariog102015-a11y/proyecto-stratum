import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
assert.match(emulator || "", /^127\.0\.0\.1:\d+$/, "Usa un emulador local (npm run test:rules).");
const project = "demo-stratum";
const database = "projects/" + project + "/databases/(default)";
const api = "http://" + emulator + "/v1/" + database + "/documents";
const cleanup = "http://" + emulator + "/emulator/v1/" + database + "/documents";
const news = {
  titulo: { stringValue: "Una noticia" }, resumen: { stringValue: "Cuerpo de prueba" },
  categoria: { stringValue: "Corporativo" }, activo: { booleanValue: true },
  fecha_creacion: { timestampValue: "2026-01-01T00:00:00Z" }
};

function token(uid) {
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  // Tokens de prueba sin firma, admitidos exclusivamente por el emulador.
  return encode({ alg: "none", typ: "JWT" }) + "." + encode({
    iss: "https://securetoken.google.com/" + project, aud: project,
    iat: now, exp: now + 3600, auth_time: now, sub: uid, user_id: uid,
    email: "admin@example.test", email_verified: true,
    firebase: { sign_in_provider: "password", identities: {} }
  }) + ".";
}

const admin = token("editor-aprobado");
const stranger = token("cuenta-ajena");

async function request(path, { method, body, auth, status = 200 } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = "Bearer " + auth;
  const response = await fetch(api + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  assert.equal(response.status, status, method + " " + path + " " + JSON.stringify(data));
  return data;
}

function write(path, fields, auth, status) {
  return request("/" + path, { method: "PATCH", body: { fields }, auth, status });
}

function read(path, auth, status) {
  return request("/" + path, { method: "GET", auth, status });
}

async function reset() {
  const response = await fetch(cleanup, { method: "DELETE" });
  assert.equal(response.ok, true, await response.text());
}

before(async () => {
  await reset();
  await write("administradores/editor-aprobado", { rol: { stringValue: "editor" } }, "owner");
  await write("configuracion/registro", { codigo_hash: { stringValue: "hash ficticio" } }, "owner");
  await write("noticias/activa", news, "owner");
  await write("noticias/retirada", { ...news, activo: { booleanValue: false } }, "owner");
});

after(reset);

test("un correo coincidente no habilita a un UID ajeno ni permite inicializar permisos", async () => {
  for (const auth of [undefined, stranger]) {
    await write("administradores/cuenta-ajena", {}, auth, 403);
    await write("configuracion/seguridad", {}, auth, 403);
    await write("noticias/ajena", news, auth, 403);
    await read("configuracion/registro", auth, 403);
  }
});

test("el público solo puede leer noticias activas y con un límite en la consulta", async () => {
  const published = {
    fieldFilter: { field: { fieldPath: "activo" }, op: "EQUAL", value: { booleanValue: true } }
  };
  const list = (constraints, status) => request(":runQuery", {
    method: "POST", body: { structuredQuery: { from: [{ collectionId: "noticias" }], ...constraints } }, status
  });
  const result = await list({ where: published, limit: 20,
    orderBy: [{ field: { fieldPath: "fecha_creacion" }, direction: "DESCENDING" }] });
  assert.deepEqual(result.map(item => item.document?.name.split("/").at(-1)), ["activa"]);
  await read("noticias/activa");
  await read("noticias/retirada", undefined, 403);
  await list({ limit: 20 }, 403);
  await list({ where: published }, 403);
  await list({ where: published, limit: 21 }, 403);
});

test("un UID autorizado publica, retira y elimina solo lo retirado, sin delegar permisos", async () => {
  await read("administradores/editor-aprobado", admin);
  await read("administradores/cuenta-ajena", admin, 403);
  await read("administradores", admin, 403);
  await read("noticias/retirada", admin);
  await write("administradores/cuenta-ajena", {}, admin, 403);
  await request("/administradores/editor-aprobado", { method: "DELETE", auth: admin, status: 403 });

  const path = "noticias/creada-por-admin";
  await write(path, news, admin);
  await write(path, { ...news, activo: { stringValue: "sí" } }, admin, 403);
  await write(path, { ...news, fecha_creacion: { stringValue: "fecha inválida" } }, admin, 403);
  await write(path, { ...news, categoria: { stringValue: "" } }, admin, 403);
  await write(path, { ...news, createdAt: { mapValue: { fields: {} } } }, admin, 403);
  await write(path, { ...news, createdAt: { timestampValue: "2025-01-01T00:00:00Z" },
    updatedAt: { stringValue: "2025-01-02T00:00:00Z" } }, admin);
  await write(path, news, admin);
  // Una noticia publicada necesita resumen; un borrador no.
  for (const resumen of ["", "  \n "]) {
    await write(path, { ...news, resumen: { stringValue: resumen } }, admin, 403);
  }
  await write(path, { ...news, activo: { booleanValue: false }, borrador: { booleanValue: true },
    resumen: { stringValue: "" } }, admin);
  // Imagen y enlace solo con los formatos del panel: HTTPS o una imagen del propio sitio.
  for (const [campo, valor] of [["enlace", "javascript:alert(1)"], ["enlace", "http://ejemplo.test"],
    ["imagen", "data:image/png;base64,AAAA"], ["imagen", "http://ejemplo.test/a.png"],
    ["imagen", "img/../secreto.png"], ["imagen", "https://ejemplo.test/a b.png"]]) {
    await write(path, { ...news, [campo]: { stringValue: valor } }, admin, 403);
  }
  await write(path, { ...news, imagen: { stringValue: "img/entidades/Logo ANM (2).WEBP" },
    enlace: { stringValue: "https://ejemplo.test/noticia?id=1" } }, admin);
  await write(path, { ...news, imagen: { stringValue: "https://ejemplo.test/a.png" },
    enlace: { stringValue: "" } }, admin);
  await write(path, news, admin);
  // Un borrador queda oculto al público y no puede estar publicado a la vez.
  await write(path, { ...news, activo: { booleanValue: true }, borrador: { booleanValue: true } }, admin, 403);
  await write(path, { ...news, borrador: { stringValue: "sí" } }, admin, 403);
  await write(path, { ...news, activo: { booleanValue: false }, borrador: { booleanValue: true } }, admin);
  await read(path, undefined, 403);
  // Ni un borrador ni una noticia publicada se pueden eliminar.
  await request("/" + path, { method: "DELETE", auth: admin, status: 403 });
  await write(path, { ...news, borrador: { booleanValue: false } }, admin);
  await read(path);
  await request("/" + path, { method: "DELETE", auth: admin, status: 403 });
  await write(path, { ...news, activo: { booleanValue: false } }, admin);
  await read(path, undefined, 403);
  // Una noticia retirada solo la elimina un administrador.
  await request("/" + path, { method: "DELETE", status: 403 });
  await request("/" + path, { method: "DELETE", auth: stranger, status: 403 });
  await request("/" + path, { method: "DELETE", auth: admin });
  await read(path, admin, 404);
});

test("un respaldo inválido no deja una restauración parcial", async () => {
  const valid = "noticias/respaldo-valido";
  const update = (path, fields) => ({ update: { name: database + "/documents/" + path, fields } });
  await request(":commit", {
    method: "POST", auth: admin, status: 403,
    body: { writes: [update(valid, news), update("noticias/respaldo-invalido", { ...news, activo: { stringValue: "error" } })] }
  });
  await read(valid, admin, 404);
});
