const SALE = "🔥 Sale", USED = "♻️ Second hand";
const isUsed = p => !!p.condition && !/^new$/i.test(p.condition);
const catName = c => typeof c === "string" ? c : c.name;
const subsOf = name => {
const c = (shop.categories || []).find(c => catName(c) === name);
return c && Array.isArray(c.subcategories) ? c.subcategories : [];
};
const catObj = name => (shop.categories || []).find(c => typeof c === "object" && c.name === name) || {};
const subImage = (cat, name) => (catObj(cat).subImages || {})[name] || "";
const brandsOf = () => shop.brands && shop.brands.length ? shop.brands.map(b => typeof b === "string" ? b : b.name)
: [...new Set(shop.products.map(p => p.brand).filter(Boolean))].sort();

function chipRow(box, items, cur, allLabel, pick){
box.textContent = "";
for (const v of ["All", ...items]){
const b = el("button", "chip", v === "All" ? allLabel : v); b.type = "button";
b.setAttribute("aria-pressed", String(v === cur));
b.onclick = () => pick(v);
box.appendChild(b);
}
}

function renderChips(){
const specials = [...(shop.products.some(onSale) ? [SALE] : []), ...(shop.products.some(isUsed) ? [USED] : [])];
chipRow($("chips"), [...specials, ...(shop.categories || []).map(catName)], cat, "All", v => { cat = v; sub = "All"; renderChips(); renderGrid(); });
[...$("chips").children].forEach(b => {
if (b.textContent === SALE) b.classList.add("sale"); if (b.textContent === USED) b.classList.add("used");
const ci = catObj(b.textContent).image;
if (ci){ const im = el("img", "cicon"); im.src = ci; im.alt = ""; im.onerror = () => im.remove(); b.prepend(im); }
});
let sb = $("subchips");
if (!sb){ sb = el("div", "chips sub"); sb.id = "subchips"; $("chips").after(sb); }
const subs = cat === "All" ? [] : subsOf(cat);
sb.hidden = !subs.length;
if (subs.length) subTiles(sb, subs);
const brands = brandsOf();
let sel = $("brandSel");
if (!sel && brands.length){
const row = el("div", "titlebar");
$("shopName").before(row); row.appendChild($("shopName"));
sel = el("select"); sel.id = "brandSel"; sel.setAttribute("aria-label", "Filter by brand");
sel.onchange = () => { brand = sel.value; renderGrid(); };
row.appendChild(sel);
}
if (sel){
sel.textContent = "";
for (const v of ["All", ...brands]){ const o = el("option", "", v === "All" ? "All brands" : v); o.value = v; sel.appendChild(o); }
sel.value = brand;
}
}

function cardFor(p){
const n = qtyOf(p.id);
const card = el("div", "card" + (p.inStock ? "" : " out") + (n ? " picked" : ""));
card.setAttribute("role", "button"); card.tabIndex = 0;
card.setAttribute("aria-label", "View " + p.name);
card.onclick = () => openProduct(p.id);
card.onkeydown = e => { if (e.key === "Enter"){ e.preventDefault(); openProduct(p.id); } };
const pic = picture(p, "pic");
const off = offBadge(p); if (off) pic.appendChild(off);
if (isUsed(p)) pic.appendChild(el("span", "usedtag", "Used"));
if (n) pic.appendChild(el("span", "count", n));
if (p.inStock){
const plus = el("button", "plus", "+"); plus.type = "button";
plus.setAttribute("aria-label", "Add " + p.name);
plus.onclick = e => {
e.stopPropagation();
if (optNames(p).length) return openProduct(p.id);
addToCart(p.id, {}, 1); refresh();
};
pic.appendChild(plus);
} else pic.appendChild(el("span", "soldtag", "Sold out"));
card.appendChild(pic);
const info = el("div", "info");
if (p.brand) info.appendChild(el("div", "brand", p.brand));
info.append(el("div", "name", p.name), priceTag(p));
card.appendChild(info);
return card;
}

function renderGrid(){
const grid = $("grid"); grid.textContent = "";
const list = shop.products.filter(p =>
(cat === "All" || (cat === SALE ? onSale(p) : cat === USED ? isUsed(p) : p.category === cat)) &&
(sub === "All" || p.subcategory === sub) &&
(brand === "All" || p.brand === brand));
if (!list.length){ grid.appendChild(el("div", "empty", "No products here yet.")); return; }
list.forEach(p => grid.appendChild(cardFor(p)));
}

function subTiles(box, subs){
box.textContent = ""; box.className = "subtiles";
const inCat = shop.products.filter(p => p.category === cat);
const pick = v => { sub = v; renderChips(); renderGrid(); };
for (const v of ["All", ...subs]){
const list = v === "All" ? inCat : inCat.filter(p => p.subcategory === v);
const b = el("button", "stile"); b.type = "button";
b.setAttribute("aria-pressed", String(v === sub));
const pic = el("span", "spic");
const src = (v !== "All" && subImage(cat, v)) || list.map(p => photos(p)[0]).find(Boolean);
if (v === "All") pic.textContent = "▦";
else if (src){ const im = el("img"); im.src = src; im.alt = ""; im.loading = "lazy"; pic.appendChild(im); }
else pic.textContent = (list[0] && list[0].emoji) || "•";
b.append(pic, el("span", "sname", v === "All" ? "All " + cat : v.replace(/^Outdoor Wearable-/, "")), el("span", "scount", list.length + (list.length === 1 ? " item" : " items")));
b.onclick = () => pick(v);
box.appendChild(b);
}
}
