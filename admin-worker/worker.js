// NP-Shop admin service (Cloudflare Worker "sweet-flower-2788").
// Saves product photos into the GitHub repo that hosts np-shop-kh.com.
// Secrets (Cloudflare → Worker → Settings → Variables and Secrets):
//   ADMIN_PASSWORD  password your team types on np-shop-kh.com/admin
//   GITHUB_TOKEN    fine-grained GitHub token, repo my-shop, Contents: read & write
const REPO = "narakrongchan/my-shop";
const BRANCH = "main";
const ALLOWED_ORIGINS = ["https://np-shop-kh.com", "https://www.np-shop-kh.com"];
const MAX_BYTES = 3 * 1024 * 1024;

const cors = origin => ({
  "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Vary": "Origin",
});
const json = (data, status, origin) =>
  new Response(JSON.stringify(data), { status: status || 200, headers: { "Content-Type": "application/json", ...cors(origin) } });

async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0; for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0;
}

const b64ToUtf8 = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, "")), c => c.charCodeAt(0)));
const utf8ToB64 = s => { const bytes = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(bin); };

async function gh(env, path, init) {
  const res = await fetch("https://api.github.com/repos/" + REPO + path, {
    ...init,
    headers: { "Authorization": "Bearer " + env.GITHUB_TOKEN, "Accept": "application/vnd.github+json", "User-Agent": "np-shop-admin", "X-GitHub-Api-Version": "2022-11-28", ...(init && init.headers) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("GitHub " + res.status + ": " + (body.message || "error"));
  return body;
}

async function readProducts(env) {
  const f = await gh(env, "/contents/products.json?ref=" + BRANCH);
  return { sha: f.sha, data: JSON.parse(b64ToUtf8(f.content)) };
}

async function writeProducts(env, sha, data, message) {
  return gh(env, "/contents/products.json", {
    method: "PUT",
    body: JSON.stringify({ message, branch: BRANCH, sha, content: utf8ToB64(JSON.stringify(data)) }),
  });
}

// Apply a change to products.json, retrying once if someone else saved at the same time.
async function updateProducts(env, message, change) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { sha, data } = await readProducts(env);
    const result = change(data);
    try { await writeProducts(env, sha, data, message); return result; }
    catch (e) { if (!/GitHub 409|GitHub 422/.test(e.message) || attempt === 2) throw e; }
  }
}

const findProduct = (data, id) => {
  const p = (data.products || []).find(x => x.id === id);
  if (!p) throw new Error("Product not found: " + id);
  return p;
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    const url = new URL(request.url);
    try {
      if (!env.ADMIN_PASSWORD || !env.GITHUB_TOKEN) return json({ error: "Admin service is not set up yet (missing secrets)." }, 500, origin);
      const auth = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (!auth || !(await sameSecret(auth, env.ADMIN_PASSWORD))) {
        await new Promise(r => setTimeout(r, 800));
        return json({ error: "Wrong password" }, 401, origin);
      }

      if (request.method === "GET" && url.pathname === "/products") {
        const { data } = await readProducts(env);
        return json({ products: data.products.map(p => ({ id: p.id, name: p.name, brand: p.brand, category: p.category, images: p.images || [] })) }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/photo") {
        const body = await request.json();
        const id = String(body.id || "");
        const mode = body.mode === "replace" ? "replace" : "add";
        const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(body.image || "");
        if (!/^[a-z0-9-]+$/.test(id) || !m) return json({ error: "Bad request" }, 400, origin);
        const ext = m[1] === "jpeg" ? "jpg" : m[1];
        if (m[2].length * 0.75 > MAX_BYTES) return json({ error: "Photo is too large (max 3 MB)" }, 400, origin);
        const { data } = await readProducts(env);
        const name = findProduct(data, id).name;
        const path = "images/products/" + id + "-" + Date.now().toString(36) + "." + ext;
        await gh(env, "/contents/" + path, { method: "PUT", body: JSON.stringify({ message: "Admin: photo for " + name, branch: BRANCH, content: m[2] }) });
        const images = await updateProducts(env, "Admin: " + (mode === "replace" ? "set" : "add") + " photo for " + name, d => {
          const p = findProduct(d, id);
          p.images = mode === "replace" ? [path] : [...(p.images || []), path];
          return p.images;
        });
        return json({ ok: true, path, images }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/photo/remove") {
        const body = await request.json();
        const id = String(body.id || ""), src = String(body.src || "");
        const images = await updateProducts(env, "Admin: remove a photo", d => {
          const p = findProduct(d, id);
          p.images = (p.images || []).filter(x => x !== src);
          return p.images;
        });
        return json({ ok: true, images }, 200, origin);
      }

      if (request.method === "POST" && url.pathname === "/photo/first") {
        const body = await request.json();
        const id = String(body.id || ""), src = String(body.src || "");
        const images = await updateProducts(env, "Admin: change main photo", d => {
          const p = findProduct(d, id);
          if ((p.images || []).includes(src)) p.images = [src, ...p.images.filter(x => x !== src)];
          return p.images;
        });
        return json({ ok: true, images }, 200, origin);
      }

      return json({ error: "Not found" }, 404, origin);
    } catch (e) {
      return json({ error: e.message || String(e) }, 500, origin);
    }
  },
};
