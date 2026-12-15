// NP-Shop admin service (Cloudflare Worker "np-shop-admin").
// Saves product photos, categories and promotion banners into the GitHub repo
// that hosts np-shop-kh.com.
// Secrets (Cloudflare → Worker → Settings → Variables and Secrets):
//   ADMIN_PASSWORD  password your team types on np-shop-kh.com/admin
//   GITHUB_TOKEN    fine-grained GitHub token, repo my-shop, Contents: read & write
import { WorkerEntrypoint } from "cloudflare:workers";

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

const clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max || 80);
const okImagePath = (v, folder) => typeof v === "string" && new RegExp("^images/" + folder + "/[a-z0-9-]+\\.(jpg|png|webp)$").test(v) ? v : "";

// Check and tidy the category list sent by the admin page.
function cleanCategories(list) {
  if (!Array.isArray(list)) throw new Error("Bad category list");
  const seen = new Set();
  return list.map(c => {
    const name = clean(c && c.name);
    if (!name) throw new Error("Every category needs a name");
    if (seen.has(name.toLowerCase())) throw new Error("Two categories are called " + name);
    seen.add(name.toLowerCase());
    const subSeen = new Set(), subs = [], subImages = {};
    for (const s of Array.isArray(c.subcategories) ? c.subcategories : []) {
      const n = clean(s);
      if (!n) throw new Error("A subcategory in " + name + " has no name");
      if (subSeen.has(n.toLowerCase())) throw new Error("Two subcategories in " + name + " are called " + n);
      subSeen.add(n.toLowerCase()); subs.push(n);
      const img = okImagePath(c.subImages && c.subImages[s], "categories");
      if (img) subImages[n] = img;
    }
    const out = { name };
    const img = okImagePath(c.image, "categories");
    if (img) out.image = img;
    out.subcategories = subs;
    if (Object.keys(subImages).length) out.subImages = subImages;
    return out;
  });
}

// Check and tidy the banner list sent by the admin page. Unknown old fields
// (emoji, colour, badge) are kept so the old text banners still look the same.
function cleanBanners(list, products) {
  if (!Array.isArray(list)) throw new Error("Bad banner list");
  return list.slice(0, 20).map(b => {
    const out = {};
    for (const k of ["title", "text", "badge", "button"]) { const v = clean(b[k], 120); if (v) out[k] = v; }
    const emoji = clean(b.emoji, 8); if (emoji) out.emoji = emoji;
    if (/^#[0-9a-f]{3,8}$/i.test(b.color || "")) out.color = b.color;
    const img = okImagePath(b.image, "banners"); if (img) out.image = img;
    if (b.product && products.some(p => p.id === b.product)) out.product = b.product;
    else if (b.category) out.category = clean(b.category);
    else if (/^https:\/\/[^\s"]+$/.test(b.link || "")) out.link = b.link.slice(0, 300);
    for (const k of ["from", "until"]) if (/^\d{4}-\d{2}-\d{2}$/.test(b[k] || "")) out[k] = b[k];
    if (!out.image && !out.title) throw new Error("Every banner needs a picture or a title");
    return out;
  });
}

function cleanBrands(list) {
  if (!Array.isArray(list)) throw new Error("Bad brand list");
  const seen = new Set();
  return list.map(b => {
    const name = clean(b && b.name, 40);
    if (!name) throw new Error("Every brand needs a name");
    if (seen.has(name.toLowerCase())) throw new Error("Two brands are called " + name);
    seen.add(name.toLowerCase());
    const out = { name };
    const logo = okImagePath(b.logo, "brands") || (typeof b.logo === "string" && /^images\/brands\/[a-z0-9.-]+\.(png|svg|jpg|webp)(\?v=\d+)?$/.test(b.logo) ? b.logo : "");
    if (logo) out.logo = logo;
    return out;
  });
}

const money = v => { const n = Math.round(Number(v) * 100) / 100; return isFinite(n) && n >= 0 ? n : null; };

// Copy the editable product fields from the admin page onto a product.
function applyDetails(p, b, d) {
  if (b.name !== undefined) { const n = clean(b.name, 120); if (!n) throw new Error("The product needs a name"); p.name = n; }
  if (b.brand !== undefined) {
    const brand = clean(b.brand, 40);
    if (brand && !(d.brands || []).some(x => (x.name || x) === brand)) throw new Error("Unknown brand: " + brand);
    p.brand = brand;
  }
  if (b.price !== undefined) { const v = money(b.price); if (v === null) throw new Error("Price must be a number"); p.price = v; }
  if (b.discountPrice !== undefined) {
    const v = b.discountPrice === "" || b.discountPrice === null ? null : money(b.discountPrice);
    if (v && v < p.price) p.discountPrice = v; else if (v && v >= p.price) throw new Error("Sale price must be lower than the normal price"); else delete p.discountPrice;
  }
  if (b.inStock !== undefined) p.inStock = !!b.inStock;
  if (b.stock !== undefined) { if (b.stock === "" || b.stock === null) delete p.stock; else { const q = Number(b.stock); if (!Number.isInteger(q) || q < 0 || q > 99999) throw new Error("Qty in stock must be a whole number from 0"); p.stock = q; p.inStock = q > 0; } }
  if (b.description !== undefined) p.description = String(b.description == null ? "" : b.description).replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim().slice(0, 2000);
  if (b.sku !== undefined) { const v = clean(b.sku, 40); if (v) p.sku = v; else delete p.sku; }
  if (b.condition !== undefined) { const v = clean(b.condition, 40); if (v) p.condition = v; else delete p.condition; }
}

const findProduct = (data, id) => {
  const p = (data.products || []).find(x => x.id === id);
  if (!p) throw new Error("Product not found: " + id);
  return p;
};

// Called only by the shop bot through a service binding (not reachable from the internet):
// lowers stock when an order is confirmed/paid and puts it back when it's cancelled.
export class StockService extends WorkerEntrypoint {
  async adjust(changes, message) {
    if (!Array.isArray(changes) || !changes.length) return [];
    return updateProducts(this.env, clean(message, 100) || "Stock update", data => {
      const out = [];
      for (const c of changes.slice(0, 50)) {
        const p = (data.products || []).find(x => x.id === c.id);
        const d = Number(c && c.delta);
        if (!p || typeof p.stock !== "number" || !Number.isInteger(d)) continue;
        p.stock = Math.max(0, Math.min(99999, p.stock + d));
        p.inStock = p.stock > 0;
        out.push({ id: p.id, name: p.name, stock: p.stock });
      }
      return out;
    });
  }
}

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
        return json({
          products: data.products.map(p => ({ id: p.id, name: p.name, brand: p.brand, category: p.category, subcategory: p.subcategory || "", images: p.images || [] })),
          categories: (data.categories || []).map(c => typeof c === "string" ? { name: c, subcategories: [] } : c),
          banners: data.banners || [],
          brands: (data.brands || []).map(b => typeof b === "string" ? { name: b } : b),
          extra: Object.fromEntries(data.products.map(p => [p.id, { price: p.price, discountPrice: p.discountPrice, inStock: p.inStock !== false, ...(typeof p.stock === "number" ? { stock: p.stock } : {}), description: p.description || "", sku: p.sku || "", condition: p.condition || "" }])),
        }, 200, origin);
      }

      // Upload a category or banner picture. Returns its path; the picture is
      // used once the category or banner list is saved.
      if (request.method === "POST" && url.pathname === "/upload") {
        const body = await request.json();
        const folder = ["banners", "categories", "brands"].includes(body.folder) ? body.folder : "";
        const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(body.image || "");
        if (!folder || !m) return json({ error: "Bad request" }, 400, origin);
        if (m[2].length * 0.75 > MAX_BYTES) return json({ error: "Picture is too large (max 3 MB)" }, 400, origin);
        const ext = m[1] === "jpeg" ? "jpg" : m[1];
        const path = "images/" + folder + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + "." + ext;
        await gh(env, "/contents/" + path, { method: "PUT", body: JSON.stringify({ message: "Admin: " + folder.slice(0, -1) + " picture", branch: BRANCH, content: m[2] }) });
        return json({ ok: true, path }, 200, origin);
      }

      // Save the whole category list. "renames" moves products (and banners)
      // from an old category / subcategory name to the new one.
      if (request.method === "POST" && url.pathname === "/categories") {
        const body = await request.json();
        const cats = cleanCategories(body.categories);
        const renames = Array.isArray(body.renames) ? body.renames : [];
        const result = await updateProducts(env, "Admin: update categories", d => {
          for (const r of renames) {
            const from = clean(r.from), to = clean(r.to), cat = clean(r.category);
            if (!from || !to) continue;
            for (const p of d.products) {
              if (r.type === "category" && p.category === from) p.category = to;
              if (r.type === "subcategory" && p.category === cat && p.subcategory === from) p.subcategory = to;
            }
            if (r.type === "category") for (const b of d.banners || []) if (b.category === from) b.category = to;
          }
          const names = new Map(cats.map(c => [c.name, c.subcategories]));
          const lost = d.products.filter(p => p.category && !names.has(p.category));
          if (lost.length) throw new Error(lost.length + " product(s) still use the category \"" + lost[0].category + "\". Move them to another category first.");
          const lostSub = d.products.filter(p => p.subcategory && !names.get(p.category).includes(p.subcategory));
          if (lostSub.length) throw new Error(lostSub.length + " product(s) still use the subcategory \"" + lostSub[0].subcategory + "\". Move them first.");
          d.categories = cats;
          return { categories: cats, products: d.products.map(p => ({ id: p.id, category: p.category, subcategory: p.subcategory || "" })) };
        });
        return json({ ok: true, ...result }, 200, origin);
      }

      // Move one product to another category / subcategory.
      if (request.method === "POST" && url.pathname === "/product/category") {
        const body = await request.json();
        const id = String(body.id || ""), cat = clean(body.category), sub = clean(body.subcategory);
        const p = await updateProducts(env, "Admin: change category", d => {
          const c = (d.categories || []).find(x => (x.name || x) === cat);
          if (!c) throw new Error("Unknown category: " + cat);
          if (sub && !(c.subcategories || []).includes(sub)) throw new Error("Unknown subcategory: " + sub);
          const p = findProduct(d, id);
          p.category = cat;
          if (sub) p.subcategory = sub; else delete p.subcategory;
          return { category: p.category, subcategory: p.subcategory || "" };
        });
        return json({ ok: true, ...p }, 200, origin);
      }

      // Change a product's name, brand, price, sale price, stock and text.
      if (request.method === "POST" && url.pathname === "/product/save") {
        const b = await request.json();
        const saved = await updateProducts(env, "Admin: edit product", d => {
          const p = findProduct(d, String(b.id || ""));
          applyDetails(p, b, d);
          return p;
        });
        return json({ ok: true, product: saved }, 200, origin);
      }

      // Add a new product (photos are added afterwards like any other product).
      if (request.method === "POST" && url.pathname === "/product/new") {
        const b = await request.json();
        const saved = await updateProducts(env, "Admin: add product", d => {
          const name = clean(b.name, 120);
          if (!name) throw new Error("The product needs a name");
          let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "product", id = base, n = 2;
          while (d.products.some(p => p.id === id)) id = base + "-" + n++;
          const cat = clean(b.category), sub = clean(b.subcategory);
          const c = (d.categories || []).find(x => (x.name || x) === cat);
          if (!c) throw new Error("Choose a category");
          const p = { id, name, brand: "", category: cat, subcategory: sub && (c.subcategories || []).includes(sub) ? sub : "", price: 0, images: [], options: {}, emoji: "📦", description: "", inStock: true };
          applyDetails(p, b, d);
          d.products.unshift(p);
          return p;
        });
        return json({ ok: true, product: saved }, 200, origin);
      }

      // Remove a product from the shop.
      if (request.method === "POST" && url.pathname === "/product/delete") {
        const b = await request.json();
        await updateProducts(env, "Admin: delete product", d => {
          const p = findProduct(d, String(b.id || ""));
          d.products = d.products.filter(x => x !== p);
          for (const bn of d.banners || []) if (bn.product === p.id) delete bn.product;
        });
        return json({ ok: true }, 200, origin);
      }

      // Save the whole brand list. "renames" moves products to the new brand name.
      if (request.method === "POST" && url.pathname === "/brands") {
        const body = await request.json();
        const brands = cleanBrands(body.brands);
        const renames = Array.isArray(body.renames) ? body.renames : [];
        const result = await updateProducts(env, "Admin: update brands", d => {
          for (const r of renames) {
            const from = clean(r.from), to = clean(r.to);
            if (from && to) for (const p of d.products) if (p.brand === from) p.brand = to;
          }
          const names = new Set(brands.map(b => b.name));
          const lost = d.products.filter(p => p.brand && !names.has(p.brand));
          if (lost.length) throw new Error(lost.length + " product(s) still use the brand \"" + lost[0].brand + "\". Change their brand first.");
          d.brands = brands;
          return { brands, products: d.products.map(p => ({ id: p.id, brand: p.brand })) };
        });
        return json({ ok: true, ...result }, 200, origin);
      }

      // Save the whole banner list (order = order in the shop).
      if (request.method === "POST" && url.pathname === "/banners") {
        const body = await request.json();
        const banners = await updateProducts(env, "Admin: update promotion banners", d => {
          d.banners = cleanBanners(body.banners, d.products);
          return d.banners;
        });
        return json({ ok: true, banners }, 200, origin);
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
