// Home page "shop window": when nothing is filtered, show a few attractive rows
// (hot deals, then each category) instead of every product. "See all" opens the full list.
let showAll = false;
const baseGrid12 = renderGrid;
const pctOff = p => onSale(p) ? (p.price - p.discountPrice) / p.price : 0;
function mixBySub(list, n){
// Round-robin across subcategories so a row shows variety, not 8 versions of one model.
const groups = new Map();
for (const p of list){ const k = p.subcategory || ""; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
const out = [], gs = [...groups.values()];
for (let i = 0; out.length < n && gs.some(g => g.length > i); i++) for (const g of gs) if (g[i] && out.length < n) out.push(g[i]);
return out;
}
function shelf(title, list, total, go, cls){
const sec = el("section", "shelf" + (cls ? " " + cls : ""));
const head = el("div", "shelfhead");
const tb = el("div", "shelftb");
tb.appendChild(el("h2", "shelftitle", title));
if (cls === "deals") tb.appendChild(el("div", "shelfsub", "Limited-time prices · while stock lasts"));
head.appendChild(tb);
const nav = el("div", "shelfnav");
head.appendChild(nav);
if (go){
const more = el("button", "seeall", "See all ›"); more.type = "button";
more.onclick = () => { go(); window.scrollTo({ top: 0, behavior: "smooth" }); };
nav.appendChild(more);
}
sec.appendChild(head);
const row = el("div", "shelfrow");
for (const [t, d] of [["‹", -1], ["›", 1]]){
const a = el("button", "shelfarrow", t); a.type = "button"; a.setAttribute("aria-label", d < 0 ? "Scroll left" : "Scroll right");
a.onclick = () => row.scrollBy({ left: d * row.clientWidth * 0.9, behavior: "smooth" });
nav.insertBefore(a, nav.querySelector(".seeall"));
}
list.forEach(p => {
const c = cardFor(p);
if (cls === "deals" && onSale(p)){
const save = el("div", "savetag", "Save " + money(p.price - p.discountPrice));
const info = c.querySelector(".info"); if (info) info.appendChild(save);
}
row.appendChild(c);
});
sec.appendChild(row);
return sec;
}
const pickCat = v => { cat = v; sub = "All"; renderChips(); renderGrid(); };
renderGrid = function(){
const grid = $("grid");
const home = !showAll && cat === "All" && sub === "All" && brand === "All";
grid.classList.toggle("home", home);
syncBrands();
if (!home) return baseGrid12();
grid.textContent = "";
const live = shop.products.filter(p => p.inStock !== false && p.price > 0);
const deals = live.filter(onSale).sort((a, b) => pctOff(b) - pctOff(a));
if (deals.length) grid.appendChild(shelf("🔥 Hot deals", deals.slice(0, 10), deals.length, () => pickCat(SALE), "deals"));
for (const c of (shop.categories || []).map(catName)){
const inCat = live.filter(p => p.category === c && !isUsed(p));
if (!inCat.length) continue;
const sorted = [...inCat].sort((a, b) => (onSale(b) - onSale(a)) || ((b.images || []).length > 0) - ((a.images || []).length > 0));
grid.appendChild(shelf(c, mixBySub(sorted, 10), inCat.length, () => pickCat(c)));
}
const used = live.filter(isUsed);
if (used.length) grid.appendChild(shelf(USED, used.slice(0, 10), used.length, () => pickCat(USED)));
const all = el("button", "browseall", "Browse all products"); all.type = "button";
all.onclick = () => { showAll = true; renderGrid(); };
grid.appendChild(all);
};
// Picking "All" again from the chips brings the shop window back.
const baseChips12 = renderChips;
renderChips = function(){ showAll = false; baseChips12(); };

// Brands stay hidden on the home page. After a category is picked, only that category's brands show.
function syncBrands(){
const sec = $("brandSec"); if (!sec) return;
const inCat = shop.products.filter(p => cat === "All" ? false : cat === SALE ? onSale(p) : cat === USED ? isUsed(p) : p.category === cat);
const have = new Set(inCat.map(p => p.brand));
if (brand !== "All" && !have.has(brand)){ brand = "All"; const s = $("brandSel"); if (s) s.value = "All"; }
let shown = 0;
sec.querySelectorAll(".btile").forEach(t => { const ok = t.dataset.brand === "All" || have.has(t.dataset.brand); t.hidden = !ok; if (ok && t.dataset.brand !== "All") shown++; });
sec.hidden = cat === "All" || shown < 2;
if (typeof markBrand === "function") markBrand();
// Put the brand row under the category chips, so it reads as "pick a brand inside this category".
const bar = document.querySelector(".catbar");
if (bar && sec.previousElementSibling !== bar) bar.after(sec);
}
