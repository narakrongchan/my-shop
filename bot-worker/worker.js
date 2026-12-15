// NP-Shop Telegram bot ("NP Sales Assistant") — Cloudflare Worker np-shop-bot.
// Settings in Cloudflare: BOT_TOKEN, WEBHOOK_SECRET (secrets), ORDER_GROUP_ID, SELLER_CHAT_ID,
// WEBAPP_URL, optional BANK_DETAILS / PAYMENT_PROVIDER_TOKEN / REPORT_CHAT_ID, and the KV binding ORDERS.
// Daily sales report: add a Cron trigger "0 15 * * *" (10 PM Cambodia time). It goes to REPORT_CHAT_ID,
// or SELLER_CHAT_ID if that isn't set. Staff can also type /report in the order group or the seller chat.
const STATUS = { new: "🆕 New", confirmed: "✅ Confirmed", shipped: "🚚 On the way", delivered: "📦 Delivered", cancelled: "❌ Cancelled" };
const PAY_LABEL = { cod: "Cash on delivery", transfer: "Bank transfer", card: "Card in Telegram" };
// Khmer wording for customers who ordered with the shop set to ខ្មែរ (order.lang === "km").
const STATUS_KM = { new: "🆕 ថ្មី", confirmed: "✅ បានបញ្ជាក់", shipped: "🚚 កំពុងដឹកជញ្ជូន", delivered: "📦 បានប្រគល់ជូន", cancelled: "❌ បានលុបចោល" };
const PAY_KM = { cod: "បង់ប្រាក់ពេលទទួលទំនិញ", transfer: "ផ្ទេរតាមធនាគារ", card: "កាតក្នុង Telegram" };
const isKm = (o) => !!o && o.lang === "km";
const tr = (o, en, km) => isKm(o) ? km : en;
const WEB_LIMIT = 5;
const WEB_WINDOW = 10 * 60;
const LOG_MAX = 20;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (shop, n) => (shop.currencySymbol || "") + n.toFixed(2);
const round2 = (n) => Math.round(n * 100) / 100;
const round6 = (n) => Math.round(n * 1e6) / 1e6;
const mapLink = (loc) => `https://maps.google.com/?q=${loc.lat},${loc.lng}`;
const lineName = (l) => l.opts ? `${l.name} (${Object.entries(l.opts).map(([k, v]) => `${k}: ${v}`).join(", ")})` : l.name;

function fmtDate(shop, iso, opts) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: shop.timeZone || "Asia/Phnom_Penh", hour12: false, ...opts }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}
function orderDate(shop, iso) {
  return fmtDate(shop, iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
const logDate = (shop, iso) => fmtDate(shop, iso, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });

function buildOrder(shop, raw, cardEnabled) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { error: "Your order couldn't be read. Please open the shop and try again." };
  }
  if (!data || data.v !== 1 || !Array.isArray(data.items) || !data.items.length)
    return { error: data && data.lang === "km" ? "កន្ត្រករបស់អ្នកទទេ។ សូមបន្ថែមទំនិញ ហើយព្យាយាមម្តងទៀត។" : "Your cart was empty. Please add something and try again." };
  const K = data.lang === "km";
  const E = (en, km) => ({ error: K ? km : en });
  const lines = [];
  for (const it of data.items.slice(0, 50)) {
    const [id, qty, rawOpts] = Array.isArray(it) ? it : [];
    const p = shop.products.find((x) => x.id === id);
    if (!p) return E("One of the products is no longer available. Please open the shop again.", "ទំនិញមួយមិនមានលក់ទៀតទេ។ សូមបើកហាងម្តងទៀត។");
    if (!p.inStock) return E(`Sorry, ${p.name} just sold out. Please remove it and order again.`, `សូមអភ័យទោស ${p.name} ទើបតែអស់ពីស្តុក។ សូមដកវាចេញ ហើយកម្មង់ម្តងទៀត។`);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return E("A quantity in your order wasn't valid. Please try again.", "ចំនួនទំនិញក្នុងការកម្មង់មិនត្រឹមត្រូវ។ សូមព្យាយាមម្តងទៀត។");
    if (typeof p.stock === "number" && qty > p.stock) return E(`Sorry, only ${p.stock} of ${p.name} left. Please change the quantity and order again.`, `សូមអភ័យទោស ${p.name} នៅសល់តែ ${p.stock} ប៉ុណ្ណោះ។ សូមកែចំនួន ហើយកម្មង់ម្តងទៀត។`);
    const opts = {};
    const given = rawOpts && typeof rawOpts === "object" ? rawOpts : {};
    for (const [k, choices] of Object.entries(p.options || {})) {
      if (!Array.isArray(choices) || !choices.length) continue;
      if (!choices.includes(given[k])) return E(`Please choose a ${k.toLowerCase()} for ${p.name} and order again.`, `សូមជ្រើសរើស ${k} សម្រាប់ ${p.name} ហើយកម្មង់ម្តងទៀត។`);
      opts[k] = given[k];
    }
    const sale = typeof p.discountPrice === "number" && p.discountPrice > 0 && p.discountPrice < p.price;
    lines.push({
      id: p.id,
      name: p.name,
      price: sale ? p.discountPrice : p.price,
      qty,
      ...Object.keys(opts).length ? { opts } : {},
      ...sale ? { was: p.price } : {}
    });
  }
  const str = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";
  const name = str(data.name, 80), phone = str(data.phone, 30), address = str(data.address, 300);
  if (!name || !phone || !address) return E("Your name, phone number and address are needed to deliver the order.", "យើងត្រូវការឈ្មោះ លេខទូរស័ព្ទ និងអាសយដ្ឋានរបស់អ្នក ដើម្បីដឹកជញ្ជូន។");
  let pay = ["cod", "transfer", "card"].includes(data.pay) ? data.pay : "cod";
  if (pay === "card" && !cardEnabled) pay = "cod";
  const items = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const delivery = typeof shop.deliveryFee === "number" ? shop.deliveryFee : null;
  let email = str(data.email, 120);
  if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) email = "";
  let loc = null;
  const L = data.loc;
  if (L && Number.isFinite(L.lat) && Number.isFinite(L.lng) && Math.abs(L.lat) <= 90 && Math.abs(L.lng) <= 180) {
    loc = { lat: round6(L.lat), lng: round6(L.lng), label: str(L.label, 30) || "Pin" };
  }
  return { order: {
    lines, name, phone, address,
    note: str(data.note, 200),
    pay,
    ...email ? { email } : {},
    ...loc ? { loc } : {},
    items: round2(items),
    delivery: delivery == null ? null : round2(delivery),
    total: round2(items + (delivery || 0)),
    currency: shop.currency || "USD",
    status: "new",
    paid: false,
    ...K ? { lang: "km" } : {}
  } };
}

function orderText(shop, o, forSeller) {
  const rows = o.lines.map((l) => `• ${esc(lineName(l))} × ${l.qty} — ${money(shop, l.price * l.qty)}${l.was ? ` <s>${money(shop, l.was * l.qty)}</s>` : ""}` +
    (forSeller && l.sn ? `\n   🔢 <i>S/N: ${esc(l.sn)}</i>` : "")).join("\n");
  const pending = o.delivery == null;
  const when = orderDate(shop, o.createdAt);
  if (!forSeller && isKm(o)) {
    return `<b>ការកម្មង់ #${o.id}</b> · ${STATUS_KM[o.status]}${o.paid ? " · 💳 បានបង់ប្រាក់" : ""}\n` +
      (when ? `🕒 ${when}\n` : "") +
      `\n${rows}\n` +
      (o.discount ? `បញ្ចុះតម្លៃ — −${money(shop, o.discount)}\n` : "") +
      (pending ? `ថ្លៃដឹកជញ្ជូន — <i>នឹងបញ្ជាក់ជូន (អាស្រ័យលើទីតាំង)</i>\n<b>សរុប — ${money(shop, o.total)} + ថ្លៃដឹកជញ្ជូន</b>\n`
        : `ថ្លៃដឹកជញ្ជូន — ${money(shop, o.delivery)}\n<b>សរុប — ${money(shop, o.total)}</b>\n`) +
      `\nការបង់ប្រាក់៖ ${PAY_KM[o.pay]}\nដឹកជូន៖ ${esc(o.name)}, ${esc(o.address)}`;
  }
  let t = `<b>Order #${o.id}</b> · ${STATUS[o.status]}${o.paid ? " · 💳 Paid" : ""}\n` +
    (when ? `🕒 ${when}\n` : "") +
    `\n${rows}\n` +
    (o.discount ? `Discount — −${money(shop, o.discount)}\n` : "") +
    (pending ? `Delivery — <i>to be confirmed (depends on location)</i>\n<b>Total — ${money(shop, o.total)} + delivery</b>\n`
      : `Delivery — ${money(shop, o.delivery)}\n<b>Total — ${money(shop, o.total)}</b>\n`) +
    `\nPayment: ${PAY_LABEL[o.pay]}\n`;
  if (forSeller) {
    t += `\n👤 ${esc(o.name)}\n📞 ${esc(o.phone)}\n`;
    if (isKm(o)) t += `🇰🇭 Customer uses Khmer (bot replies to them in Khmer)\n`;
    if (o.email) t += `✉️ ${esc(o.email)}\n`;
    t += `🏠 ${esc(o.address)}\n`;
    if (o.loc) t += `📍 <a href="${mapLink(o.loc)}">Open map (${esc(o.loc.label)})</a>\n`;
    if (o.note) t += `📝 ${esc(o.note)}\n`;
    if (o.source === "web") t += `🌐 Ordered on the website — contact the customer by phone${o.email ? " or email" : ""}`;
    else t += `Telegram: ${o.username ? "@" + esc(o.username) : `<a href="tg://user?id=${o.customerId}">open chat</a>`}`;
    if (o.invoiceNo) t += `\n🧾 E-Invoice #${String(o.invoiceNo).padStart(6, "0")}`;
    if (Array.isArray(o.log) && o.log.length) {
      t += `\n\n📋 <b>Team activity</b>\n` + o.log.map((e) => `${logDate(shop, e.t)} · ${esc(e.a)} — <b>${esc(e.by)}</b>`).join("\n");
    }
  } else {
    t += `Deliver to: ${esc(o.name)}, ${esc(o.address)}`;
  }
  return t;
}

function payAsk(shop, o, details) {
  return tr(o, `🏦 Please transfer <b>${money(shop, o.total)}</b> to:\n${details}\n\nAdd <b>#${o.id}</b> as the reference, then send a photo of the receipt here.`,
    `🏦 សូមផ្ទេរប្រាក់ <b>${money(shop, o.total)}</b> ទៅ៖\n${details}\n\nសូមសរសេរ <b>#${o.id}</b> ក្នុងចំណាំ (reference) រួចផ្ញើរូបថតបង្កាន់ដៃមកទីនេះ។`);
}

function sellerButtons(o) {
  const b = (text, st) => ({ text, callback_data: `st:${o.id}:${st}` });
  if (o.status === "cancelled" || o.status === "delivered") return { inline_keyboard: [] };
  return { inline_keyboard: [
    [{ text: o.delivery == null ? "💲 Set delivery fee" : `💲 Delivery: change (${o.delivery})`, callback_data: `df:${o.id}` }],
    ...o.paid ? [] : [[{ text: o.discount ? `🏷 Discount: change (${o.discount})` : "🏷 Add discount", callback_data: `dc:${o.id}` }]],
    [{ text: o.lines.some((l) => l.sn) ? "🔢 Serial number / origin: change" : "🔢 Add serial number / origin", callback_data: `sn:${o.id}` }],
    ...o.paid ? [] : [[{ text: "💰 Payment received → send PAID E-Invoice", callback_data: `pd:${o.id}` }]],
    o.status === "new" ? [b("✅ Confirm → send E-Invoice", "confirmed"), b("🚚 Shipped", "shipped")] : [b("🚚 Shipped", "shipped")],
    [b("📦 Delivered", "delivered"), b("❌ Cancel", "cancelled")]
  ] };
}

function feeButtons(shop, o) {
  const fees = Array.isArray(shop.deliveryFees) && shop.deliveryFees.length ? shop.deliveryFees : [1, 1.5, 2, 3, 5];
  const btn = (f) => ({ text: money(shop, f), callback_data: `dv:${o.id}:${Math.round(f * 100)}` });
  const rows = [];
  for (let i = 0; i < fees.length; i += 3) rows.push(fees.slice(i, i + 3).map(btn));
  rows.push([{ text: "🆓 Free", callback_data: `dv:${o.id}:0` }, { text: "✏️ Other amount", callback_data: `do:${o.id}` }]);
  rows.push([{ text: "« Back", callback_data: `bk:${o.id}` }]);
  return { inline_keyboard: rows };
}

function snButtons(o) {
  const rows = o.lines.map((l, i) => [{ text: `${l.sn ? "✏️" : "🔢"} ${i + 1}. ${lineName(l)}`.slice(0, 60), callback_data: `sx:${o.id}:${i}` }]);
  rows.push([{ text: "« Back", callback_data: `bk:${o.id}` }]);
  return { inline_keyboard: rows };
}

function discButtons(shop, o) {
  const amts = Array.isArray(shop.discountAmounts) && shop.discountAmounts.length ? shop.discountAmounts : [5, 10, 20, 50];
  const btn = (a) => ({ text: "−" + money(shop, a), callback_data: `dz:${o.id}:${Math.round(a * 100)}` });
  const rows = [];
  for (let i = 0; i < amts.length; i += 2) rows.push(amts.slice(i, i + 2).map(btn));
  rows.push([{ text: "🚫 No discount", callback_data: `dz:${o.id}:0` }, { text: "✏️ Other amount", callback_data: `dx:${o.id}` }]);
  rows.push([{ text: "« Back", callback_data: `bk:${o.id}` }]);
  return { inline_keyboard: rows };
}

const skuOf = (p, opts) => {
  if (!p) return "";
  if (Array.isArray(p.variants) && p.variants.length) {
    const v = p.variants.find((v) => Object.entries(v.opts || {}).every(([k, x]) => (opts || {})[k] === x));
    return v ? v.sku : p.variants.length === 1 ? p.variants[0].sku : "";
  }
  return p.sku || "";
};

// Invoice item row: [name, partNumber, price, qty, salePrice|null, serial/origin]
function invoiceUrl(shop, o, base) {
  const items = o.lines.map((l) => {
    const p = shop.products.find((x) => x.id === l.id);
    const nm = l.name + (l.opts ? " · " + Object.values(l.opts).join(" / ") : "");
    const row = [nm, skuOf(p, l.opts), l.was || l.price, l.qty];
    if (l.was || l.sn) row.push(l.was ? l.price : null);
    if (l.sn) row.push(l.sn);
    return row;
  });
  const d = { n: String(o.invoiceNo).padStart(6, "0"), t: o.paidAt || o.invoicedAt, name: o.name, phone: o.phone, addr: o.address, items, fee: o.delivery, disc: o.discount || 0, pay: o.pay, paid: !!o.paid };
  const bytes = new TextEncoder().encode(JSON.stringify(d));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return base + "invoice.html#" + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const whoName = (u) => {
  if (!u) return "Team";
  const n = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  return (n || (u.username ? "@" + u.username : "Team")).slice(0, 40);
};

// ---------- Sales reports (daily message at 10 PM + Excel file) ----------
const TZ_OFFSET_MS = 7 * 3600e3; // Cambodia time (UTC+7, no daylight saving)
const CUTOFF_HOUR = 22; // a "sales day" runs from 10 PM the day before to 10 PM

const ymd = (ms) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
const shortDay = (ms) => new Date(ms + TZ_OFFSET_MS).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
// UTC time of 10 PM Cambodia time on the given Cambodia date ("2026-12-15").
const cutoffOn = (day) => Date.parse(day + "T00:00:00Z") - TZ_OFFSET_MS + CUTOFF_HOUR * 3600e3;

// The sales day that ends at the next 10 PM after `now` (or at `now` if it is exactly 10 PM).
function salesDay(now) {
  let end = cutoffOn(ymd(now));
  if (end < now - 60e3) end += 864e5;
  return { from: end - 864e5, to: end, title: `Daily sales — ${shortDay(end - 3600e3)}`,
    range: `10 PM ${shortDay(end - 864e5)} → 10 PM ${shortDay(end)}`, file: `NP-Shop sales ${ymd(end - 3600e3)}` };
}
function monthRange(y, m) {
  const from = Date.parse(`${y}-${String(m).padStart(2, "0")}-01T00:00:00Z`) - TZ_OFFSET_MS;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const to = Date.parse(`${next}-01T00:00:00Z`) - TZ_OFFSET_MS;
  const name = new Date(from + TZ_OFFSET_MS).toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
  return { from, to, title: `Monthly sales — ${name}`, range: `1 – ${shortDay(to - 1)}`, file: `NP-Shop sales ${y}-${String(m).padStart(2, "0")}` };
}
// "/report" text after the command → a time range, or null if not understood.
function reportRange(arg, now) {
  const a = String(arg || "").trim().toLowerCase();
  if (!a || a === "today") return salesDay(now);
  if (a === "yesterday") return salesDay(salesDay(now).from - 1);
  let m = a.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) {
    const day = `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    return isNaN(Date.parse(day)) ? null : salesDay(cutoffOn(day));
  }
  if (a === "month") { const d = ymd(now); return monthRange(+d.slice(0, 4), +d.slice(5, 7)); }
  if (a === "lastmonth" || a === "last month") { const d = ymd(now); const y = +d.slice(0, 4), mo = +d.slice(5, 7); return mo === 1 ? monthRange(y - 1, 12) : monthRange(y, mo - 1); }
  m = a.match(/^(\d{4})-(\d{1,2})$/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return monthRange(+m[1], +m[2]);
  return null;
}

function summarize(orders) {
  const live = orders.filter((o) => o.status !== "cancelled");
  const sum = (list, f) => round2(list.reduce((s, o) => s + (Number(f(o)) || 0), 0));
  const products = new Map();
  for (const o of live) for (const l of o.lines || []) {
    const p = products.get(l.name) || { name: l.name, qty: 0, amount: 0 };
    p.qty += l.qty; p.amount = round2(p.amount + l.price * l.qty);
    products.set(l.name, p);
  }
  const byStatus = {};
  for (const o of orders) byStatus[o.status] = (byStatus[o.status] || 0) + 1;
  return {
    count: orders.length, live: live.length, cancelled: orders.length - live.length,
    total: sum(live, (o) => o.total), items: sum(live, (o) => o.items), delivery: sum(live, (o) => o.delivery), discount: sum(live, (o) => o.discount),
    paid: sum(live.filter((o) => o.paid), (o) => o.total), unpaid: sum(live.filter((o) => !o.paid), (o) => o.total),
    pendingDelivery: live.filter((o) => o.delivery == null).length,
    web: orders.filter((o) => o.source === "web").length, byStatus,
    top: [...products.values()].sort((a, b) => b.amount - a.amount || b.qty - a.qty)
  };
}

function reportText(shop, r, s) {
  const $ = (n) => money(shop, n);
  let t = `📊 <b>${esc(r.title)}</b>\n<i>${esc(r.range)}</i>\n\n`;
  if (!s.count) return t + "No orders in this period.";
  t += `🧾 Orders: <b>${s.count}</b>${s.cancelled ? ` (${s.cancelled} cancelled)` : ""}${s.web ? ` · ${s.web} from website` : ""}\n` +
    `💵 Sales: <b>${$(s.total)}</b>\n` +
    `   Items ${$(s.items)}${s.discount ? ` · Discounts −${$(s.discount)}` : ""} · Delivery ${$(s.delivery)}\n` +
    `💰 Paid: <b>${$(s.paid)}</b>\n⏳ Not paid yet: <b>${$(s.unpaid)}</b>\n`;
  if (s.pendingDelivery) t += `🚚 ${s.pendingDelivery} order(s) still need a delivery fee\n`;
  const st = Object.entries(s.byStatus).map(([k, n]) => `${STATUS[k] || k} ${n}`).join(" · ");
  if (st) t += `\n${st}\n`;
  if (s.top.length) t += `\n🏆 <b>Top products</b>\n` + s.top.slice(0, 5).map((p, i) => `${i + 1}. ${esc(p.name)} × ${p.qty} — ${$(p.amount)}`).join("\n") + "\n";
  return t + `\n📎 Full details are in the Excel file below.`;
}

// ---------- Tiny Excel (.xlsx) writer: no libraries needed ----------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function zip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint16(12, 0x21, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(14, 0x21, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}

// sheets: [{ name, widths: [..], rows: [[cell, ...], ...] }]
// cell: string | number | null | { v, s } where s = "b" bold, "m" money, "d" date (ms timestamp), "bm" bold money
function xlsx(sheets) {
  const x = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const col = (i) => { let s = ""; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const STYLE = { b: 1, m: 2, d: 3, bm: 4 };
  const cell = (v, ref) => {
    let s = 0;
    if (v && typeof v === "object") { s = STYLE[v.s] || 0; if (v.s === "d") v = v.v == null ? null : (v.v + TZ_OFFSET_MS) / 864e5 + 25569; else v = v.v; }
    if (v == null || v === "") return s ? `<c r="${ref}" s="${s}"/>` : "";
    if (typeof v === "number" && isFinite(v)) return `<c r="${ref}"${s ? ` s="${s}"` : ""}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  };
  const sheetXml = (sh) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (sh.freeze ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : "") +
    (sh.widths ? "<cols>" + sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("") + "</cols>" : "") +
    "<sheetData>" + sh.rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => cell(v, col(ci) + (ri + 1))).join("") + "</row>").join("") + "</sheetData>" +
    (sh.filter && sh.rows.length > 1 ? `<autoFilter ref="A1:${col(sh.rows[0].length - 1)}${sh.rows.length}"/>` : "") +
    "</worksheet>";
  const files = [
    { name: "[Content_Types].xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") + "</Types>" },
    { name: "_rels/.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: "xl/workbook.xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") + "</sheets></workbook>" },
    { name: "xl/_rels/workbook.xml.rels", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: "xl/styles.xml", data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="dd mmm yyyy hh:mm"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }))
  ];
  return zip(files);
}

function reportWorkbook(shop, r, orders, s) {
  const M = (v) => ({ v: v == null ? null : Number(v), s: "m" });
  const D = (iso) => ({ v: iso ? Date.parse(iso) : null, s: "d" });
  const B = (v) => ({ v, s: "b" });
  const BM = (v) => ({ v, s: "bm" });
  const summary = [
    [B(r.title)], [r.range], [],
    [B("Orders"), s.count], ["Cancelled", s.cancelled], ["From website", s.web],
    [B("Sales total"), BM(s.total)], ["Items", M(s.items)], ["Discounts", M(-s.discount)], ["Delivery fees", M(s.delivery)],
    [B("Paid"), BM(s.paid)], [B("Not paid yet"), BM(s.unpaid)], [],
    [B("Product"), B("Qty"), B("Amount")], ...s.top.map((p) => [p.name, p.qty, M(p.amount)])
  ];
  const head = ["Order #", "Date & time", "Source", "Status", "Paid", "Payment", "Customer", "Phone", "Telegram", "Address", "Products", "Items", "Discount", "Delivery", "Total", "E-Invoice #", "Paid at", "Note"];
  const ordersRows = [head.map(B), ...orders.map((o) => [
    o.id, D(o.createdAt), o.source === "web" ? "Website" : "Telegram", (STATUS[o.status] || o.status).replace(/^\S+\s/, ""),
    o.paid ? "Yes" : "No", PAY_LABEL[o.pay] || o.pay, o.name, o.phone, o.username ? "@" + o.username : o.customerId ? String(o.customerId) : "",
    o.address, (o.lines || []).map((l) => `${lineName(l)} ×${l.qty}`).join("; "),
    M(o.items), M(o.discount || 0), M(o.delivery), M(o.total),
    o.invoiceNo ? String(o.invoiceNo).padStart(6, "0") : "", D(o.paidAt), o.note || ""
  ])];
  const itemHead = ["Order #", "Date & time", "Status", "Paid", "Product", "Options", "SKU", "Serial no. / origin", "Qty", "Unit price", "Normal price", "Line total"];
  const itemRows = [itemHead.map(B)];
  for (const o of orders) for (const l of o.lines || []) {
    const p = (shop.products || []).find((x) => x.id === l.id);
    itemRows.push([o.id, D(o.createdAt), (STATUS[o.status] || o.status).replace(/^\S+\s/, ""), o.paid ? "Yes" : "No", l.name,
      l.opts ? Object.entries(l.opts).map(([k, v]) => `${k}: ${v}`).join(", ") : "", skuOf(p, l.opts), l.sn || "", l.qty, M(l.price), M(l.was || l.price), M(round2(l.price * l.qty))]);
  }
  return xlsx([
    { name: "Summary", widths: [34, 10, 14], rows: summary },
    { name: "Orders", widths: [9, 18, 10, 12, 6, 16, 20, 14, 16, 36, 50, 11, 10, 10, 11, 11, 18, 30], rows: ordersRows, freeze: true, filter: true },
    { name: "Items", widths: [9, 18, 12, 6, 40, 24, 14, 24, 6, 11, 12, 11], rows: itemRows, freeze: true, filter: true }
  ]);
}

function makeApp(env) {
  const BOT_TOKEN = env.BOT_TOKEN || "";
  const WEBAPP_URL = (env.WEBAPP_URL || "").replace(/\/?$/, "/");
  const SELLER_CHAT_ID = String(env.SELLER_CHAT_ID || "");
  const ORDER_GROUP_ID = String(env.ORDER_GROUP_ID || "");
  const STAFF_CHATS = [...new Set([ORDER_GROUP_ID, SELLER_CHAT_ID].filter(Boolean))];
  const CARD = env.PAYMENT_PROVIDER_TOKEN || "";
  const KV = env.ORDERS;

  async function api(method, body) {
    const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    const j = await r.json();
    if (!j.ok) throw new Error(`${method}: ${j.description}`);
    return j.result;
  }
  const say = (chat_id, text, extra) => api("sendMessage", { chat_id, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });

  async function notifyStaff(fn) {
    for (const c of STAFF_CHATS) {
      try {
        await fn(c);
      } catch (e) {
        console.log(`Could not post to ${c}: ${e.message}`);
      }
    }
  }

  let shopCache = null;
  async function loadShop() {
    if (shopCache) return shopCache;
    const r = await fetch(WEBAPP_URL + "products.json", { cf: { cacheTtl: 60 } });
    if (!r.ok) throw new Error("products.json could not be loaded");
    return shopCache = await r.json();
  }

  function bankText(shop, html = true) {
    const e = html ? esc : (s) => s;
    if (env.BANK_DETAILS) return e(env.BANK_DETAILS);
    const b = shop.bank;
    if (!b || !b.accountNumber) return "";
    return html ? `<b>${esc(b.name || "Bank")}</b>\n${b.accountName ? esc(b.accountName) + "\n" : ""}<code>${esc(b.accountNumber)}</code>`
      : [b.name || "Bank", b.accountName, b.accountNumber].filter(Boolean).join("\n");
  }

  const shopUrl = () => WEBAPP_URL + "?v=" + Math.floor(Date.now() / 36e5).toString(36) + (CARD ? "&pay=1" : "");
  const shopKeyboard = () => ({ keyboard: [[{ text: "🛍 Open shop", web_app: { url: shopUrl() } }]], resize_keyboard: true, is_persistent: true });
  const getOrder = async (id) => KV.get("order:" + id, "json");
  const putOrder = (o) => KV.put("order:" + o.id, JSON.stringify(o));

  async function newOrderId() {
    let id = Number(await KV.get("next")) || 1001;
    while (await KV.get("order:" + id)) id++;
    await KV.put("next", String(id + 1));
    return id;
  }

  async function openOrders() {
    const out = [];
    let cursor;
    do {
      const page = await KV.list({ prefix: "order:", cursor });
      for (const k of page.keys) {
        const o = await KV.get(k.name, "json");
        if (o && !["delivered", "cancelled"].includes(o.status)) out.push(o);
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    return out.sort((a, b) => a.id - b.id);
  }

  async function ordersBetween(from, to) {
    const out = [];
    let cursor;
    do {
      const page = await KV.list({ prefix: "order:", cursor });
      for (const k of page.keys) {
        const o = await KV.get(k.name, "json");
        const t = o && Date.parse(o.createdAt);
        if (t >= from && t < to) out.push(o);
      }
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
    return out.sort((a, b) => a.id - b.id);
  }

  // Sends the sales summary for a time range, with the Excel file when there are orders.
  async function sendReport(chat, r) {
    const shop = await loadShop();
    const orders = await ordersBetween(r.from, r.to);
    const s = summarize(orders);
    await say(chat, reportText(shop, r, s));
    if (!orders.length) return;
    const form = new FormData();
    form.append("chat_id", String(chat));
    form.append("caption", `${r.title} (${orders.length} orders)`);
    form.append("document", new Blob([reportWorkbook(shop, r, orders, s)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), r.file + ".xlsx");
    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: "POST", body: form });
    const j = await res.json().catch(() => ({}));
    if (!j.ok) throw new Error("sendDocument: " + (j.description || res.status));
  }

  // Called by the Cloudflare cron trigger every night at 10 PM Cambodia time.
  async function dailyReport(now) {
    const chat = String(env.REPORT_CHAT_ID || SELLER_CHAT_ID || "");
    if (!chat) return console.log("Daily report: no REPORT_CHAT_ID or SELLER_CHAT_ID set");
    await sendReport(chat, salesDay(now));
  }

  // Remember every staff copy of an order so all of them stay up to date.
  function rememberMsg(o, chat, message_id) {
    o.msgs = (o.msgs || []).filter((m) => !(String(m.chat) === String(chat) && m.message_id === message_id));
    o.msgs.push({ chat, message_id });
    if (o.msgs.length > 6) o.msgs = o.msgs.slice(-6);
  }
  function addLog(o, action, user) {
    o.log = o.log || [];
    o.log.push({ a: action, by: typeof user === "string" ? user : whoName(user), t: new Date().toISOString() });
    if (o.log.length > LOG_MAX) o.log = o.log.slice(-LOG_MAX);
  }
  async function refreshStaff(shop, o, where, markup) {
    const targets = [...(o.msgs || [])];
    if (where && !targets.some((m) => String(m.chat) === String(where.chat) && m.message_id === where.message_id)) targets.push(where);
    for (const m of targets) {
      const isHere = where && String(m.chat) === String(where.chat) && m.message_id === where.message_id;
      await api("editMessageText", {
        chat_id: m.chat, message_id: m.message_id, text: orderText(shop, o, true), parse_mode: "HTML",
        disable_web_page_preview: true, reply_markup: isHere && markup ? markup : sellerButtons(o)
      }).catch(() => {});
    }
  }

  async function postToStaff(shop, o, title) {
    await notifyStaff(async (c) => {
      const sent = await say(c, title + "\n\n" + orderText(shop, o, true), { reply_markup: sellerButtons(o) });
      rememberMsg(o, c, sent.message_id);
      if (o.loc)
        await api("sendLocation", { chat_id: c, latitude: o.loc.lat, longitude: o.loc.lng, reply_to_message_id: sent.message_id }).catch(() => {});
    });
    await putOrder(o);
  }

  async function onMessage(m) {
    const chat = m.chat.id;
    if (m.web_app_data) return onOrder(m, await loadShop());
    if (m.successful_payment) {
      const shop2 = await loadShop();
      const o = await getOrder(m.successful_payment.invoice_payload);
      if (!o) return;
      o.paid = true;
      if (o.status === "new") o.status = "confirmed";
      o.paidAt = new Date().toISOString();
      addLog(o, "💳 Paid by card", "Customer");
      await putOrder(o);
      await syncStock(o);
      await say(chat, tr(o, `💳 Payment received for order #${o.id}. Thank you! We're preparing it now.`, `💳 យើងបានទទួលការបង់ប្រាក់សម្រាប់ការកម្មង់ #${o.id}។ អរគុណ! យើងកំពុងរៀបចំទំនិញឥឡូវនេះ។`));
      await refreshStaff(shop2, o, null);
      await sendInvoiceToCustomer(shop2, o, "card");
      return;
    }
    const text = (m.text || "").trim();
    if (m.reply_to_message) {
      const askRaw = await KV.get(`ask:${chat}:${m.reply_to_message.message_id}`);
      if (askRaw) {
        const okChat = STAFF_CHATS.includes(String(chat)) || String(m.from && m.from.id) === SELLER_CHAT_ID;
        if (!okChat) return;
        const ask = JSON.parse(askRaw);
        const shop2 = await loadShop();
        const o = await getOrder(ask.id);
        if (!o) return say(chat, "Order not found.");
        if (ask.kind === "sn") {
          const sn = text.replace(/\s+/g, " ").replace(/^s\s*\/?\s*n\b\s*[:#.-]?\s*/i, "").slice(0, 200) || (text.trim() === "-" ? "-" : "");
          if (!sn) return say(chat, "⚠️ Please reply with the serial number (and where it comes from, if you like).", { reply_to_message_id: m.message_id });
          const l = o.lines[ask.idx];
          if (!l) return say(chat, "That item is no longer in the order.");
          const clear = sn === "-";
          if (clear) delete l.sn; else l.sn = sn;
          addLog(o, clear ? `🔢 S/N removed (item ${ask.idx + 1})` : `🔢 S/N item ${ask.idx + 1}: ${sn}`, m.from);
          await putOrder(o);
          await KV.delete(`ask:${chat}:${m.reply_to_message.message_id}`);
          await refreshStaff(shop2, o, ask.where);
          let note = "";
          if (o.invoiceNo) {
            await sendInvoiceToCustomer(shop2, o, "update");
            note = o.customerId ? " Updated E-Invoice sent to the customer." : " Updated E-Invoice posted above.";
          }
          return say(chat, `✅ Order #${o.id}, item ${ask.idx + 1}: ${clear ? "serial number removed" : "S/N saved"}.${note}`);
        }
        const fee = parseFee(text);
        if (fee == null)
          return say(chat, "⚠️ Please reply with just the amount, for example <code>1.75</code>.", { reply_to_message_id: m.message_id });
        const note = ask.kind === "disc" ? await setDiscount(shop2, o, fee, ask.where, m.from) : await setFee(shop2, o, fee, ask.where, m.from);
        await KV.delete(`ask:${chat}:${m.reply_to_message.message_id}`);
        return say(chat, `✅ Order #${o.id}: ${ask.kind === "disc" ? "discount " + money(shop2, fee) : "delivery " + (fee ? money(shop2, fee) : "free")}. ${esc(note)}`);
      }
    }
    const cmd = text.split(/\s+/)[0].replace(/@\w+$/, "").toLowerCase();
    const isGroup = m.chat.type === "group" || m.chat.type === "supergroup";
    if (cmd === "/myid") {
      return say(chat, isGroup ? `This group's ID is <code>${chat}</code>.\nPut it in the Worker settings as ORDER_GROUP_ID to receive orders in this group.`
        : `Your chat ID is <code>${chat}</code>.\nPut it in the Worker settings as SELLER_CHAT_ID to receive orders here.`);
    }
    if (cmd === "/orders" && STAFF_CHATS.includes(String(chat))) {
      const shop2 = await loadShop();
      const open = await openOrders();
      if (!open.length) return say(chat, "No open orders right now.");
      for (const o of open.slice(-20)) {
        const sent = await say(chat, orderText(shop2, o, true), { reply_markup: sellerButtons(o) });
        rememberMsg(o, chat, sent.message_id);
        await putOrder(o);
      }
      return;
    }
    if (cmd === "/report" && (STAFF_CHATS.includes(String(chat)) || String(m.from && m.from.id) === SELLER_CHAT_ID)) {
      const r = reportRange(text.split(/\s+/).slice(1).join(" "), Date.now());
      if (!r) return say(chat, "📊 <b>Sales report</b>\n/report — today (since 10 PM yesterday)\n/report yesterday\n/report 2026-12-15 — that day\n/report month — this month so far\n/report lastmonth\n/report 2026-12 — that month");
      return sendReport(chat, r);
    }
    if (m.chat.type !== "private") return;
    const shop = await loadShop();
    if ((m.photo || m.document) && STAFF_CHATS.length) {
      const who = esc([m.from && m.from.first_name, m.from && m.from.last_name].filter(Boolean).join(" ") || "Customer") + (m.from && m.from.username ? ` (@${esc(m.from.username)})` : "");
      const lastId = await KV.get("cust:" + chat);
      const last = lastId ? await getOrder(lastId) : null;
      const about = last ? ` for order <b>#${last.id}</b> (${money(shop, last.total)})` : "";
      await notifyStaff(async (c) => {
        await say(c, `🧾 Receipt from ${who}${about}:`);
        await api("forwardMessage", { chat_id: c, from_chat_id: chat, message_id: m.message_id });
      });
      return say(chat, tr(last, "🧾 Thanks! We got your receipt and will confirm your order soon.", "🧾 អរគុណ! យើងបានទទួលបង្កាន់ដៃរបស់អ្នក ហើយនឹងបញ្ជាក់ការកម្មង់ឆាប់ៗនេះ។"));
    }
    return say(chat, `👋 សូមស្វាគមន៍មកកាន់ <b>${esc(shop.shopName)}</b>!\nចុច <b>🛍 Open shop</b> ខាងក្រោម ដើម្បីមើល និងកម្មង់ទំនិញ។\n\n👋 Welcome to <b>${esc(shop.shopName)}</b>!\nTap <b>🛍 Open shop</b> below to browse and order.`, { reply_markup: shopKeyboard() });
  }

  async function onOrder(m, shop) {
    const chat = m.chat.id;
    const res = buildOrder(shop, m.web_app_data.data, !!CARD);
    if (res.error) return say(chat, "⚠️ " + esc(res.error), { reply_markup: shopKeyboard() });
    const o = { id: await newOrderId(), ...res.order, source: "telegram", customerId: chat, username: m.from && m.from.username || "", createdAt: new Date().toISOString() };
    await putOrder(o);
    await KV.put("cust:" + chat, String(o.id));
    await say(chat, tr(o, "🎉 Thanks! We got your order.", "🎉 អរគុណ! យើងបានទទួលការកម្មង់របស់អ្នកហើយ។") + "\n\n" + orderText(shop, o, false), { reply_markup: shopKeyboard() });
    if (o.delivery == null) {
      await say(chat, tr(o, `🚚 We'll check your location and message you the delivery fee and final total for order <b>#${o.id}</b> shortly.`, `🚚 យើងនឹងពិនិត្យទីតាំងរបស់អ្នក ហើយផ្ញើថ្លៃដឹកជញ្ជូន និងតម្លៃសរុបសម្រាប់ការកម្មង់ <b>#${o.id}</b> ឆាប់ៗនេះ។`));
    } else if (o.pay === "card") {
      await sendCardInvoice(shop, o);
    } else if (o.pay === "transfer") {
      const details = bankText(shop);
      await say(chat, details ? payAsk(shop, o, details)
        : tr(o, `🏦 We'll send you the bank details for <b>${money(shop, o.total)}</b> shortly.`, `🏦 យើងនឹងផ្ញើព័ត៌មានគណនីធនាគារសម្រាប់ <b>${money(shop, o.total)}</b> ឆាប់ៗនេះ។`));
    }
    await postToStaff(shop, o, "🛒 <b>New order!</b>");
  }

  async function sendCardInvoice(shop, o) {
    const minor = (n) => Math.round(n * 100);
    const prices = o.lines.map((l) => ({ label: `${lineName(l)} × ${l.qty}`.slice(0, 64), amount: minor(l.price * l.qty) }));
    if (o.delivery) prices.push({ label: tr(o, "Delivery", "ថ្លៃដឹកជញ្ជូន"), amount: minor(o.delivery) });
    await api("sendInvoice", {
      chat_id: o.customerId,
      title: tr(o, `Order #${o.id}`, `ការកម្មង់ #${o.id}`),
      description: `${shop.shopName} — ${o.lines.length} item(s)`.slice(0, 255),
      payload: String(o.id),
      provider_token: CARD,
      currency: o.currency,
      prices
    });
  }

  async function setFee(shop, o, fee, where, user) {
    const first = o.delivery == null;
    o.delivery = round2(fee);
    o.total = round2(o.items + o.delivery - (o.discount || 0));
    addLog(o, `💲 Delivery ${o.delivery ? money(shop, o.delivery) : "free"}`, user);
    await putOrder(o);
    await refreshStaff(shop, o, where);
    if (o.customerId) {
      let t = tr(o, `🚚 Delivery fee for order <b>#${o.id}</b>: <b>${o.delivery ? money(shop, o.delivery) : "free"}</b>\nYour total is <b>${money(shop, o.total)}</b>.`,
        `🚚 ថ្លៃដឹកជញ្ជូនសម្រាប់ការកម្មង់ <b>#${o.id}</b>៖ <b>${o.delivery ? money(shop, o.delivery) : "ឥតគិតថ្លៃ"}</b>\nតម្លៃសរុបរបស់អ្នកគឺ <b>${money(shop, o.total)}</b>។`);
      if (o.pay === "transfer" && !o.paid) {
        const details = bankText(shop);
        if (details) t += "\n\n" + payAsk(shop, o, details);
      }
      await say(o.customerId, t).catch(() => {});
      if (o.pay === "card" && !o.paid && first) await sendCardInvoice(shop, o).catch(() => {});
      return `Customer told: total ${money(shop, o.total)}`;
    }
    return `Website order: call ${o.name} on ${o.phone} — total ${money(shop, o.total)}`;
  }

  async function setDiscount(shop, o, amt, where, user) {
    if (o.paid) return `Order #${o.id} is already paid — discount not changed.`;
    if (amt > o.items) return `Discount can't be more than the items total (${money(shop, o.items)}).`;
    o.discount = round2(amt);
    o.total = round2(o.items + (o.delivery || 0) - o.discount);
    addLog(o, o.discount ? `🏷 Discount −${money(shop, o.discount)}` : "🏷 Discount removed", user);
    await putOrder(o);
    await refreshStaff(shop, o, where);
    if (o.customerId) {
      const pending = o.delivery == null;
      let t = isKm(o) ? (o.discount ? `🏷 ដំណឹងល្អ! ការកម្មង់ <b>#${o.id}</b> ទទួលបានការបញ្ចុះតម្លៃ <b>${money(shop, o.discount)}</b>។\nតម្លៃសរុបថ្មីគឺ <b>${money(shop, o.total)}</b>${pending ? " + ថ្លៃដឹកជញ្ជូន" : ""}។`
          : `🏷 ការបញ្ចុះតម្លៃលើការកម្មង់ <b>#${o.id}</b> ត្រូវបានដកចេញ។ តម្លៃសរុបគឺ <b>${money(shop, o.total)}</b>${pending ? " + ថ្លៃដឹកជញ្ជូន" : ""}។`)
        : o.discount ? `🏷 Good news! A discount of <b>${money(shop, o.discount)}</b> was applied to order <b>#${o.id}</b>.\nYour new total is <b>${money(shop, o.total)}</b>${pending ? " + delivery" : ""}.`
        : `🏷 The discount on order <b>#${o.id}</b> was removed. Your total is <b>${money(shop, o.total)}</b>${pending ? " + delivery" : ""}.`;
      if (o.pay === "transfer" && !pending) {
        const details = bankText(shop);
        if (details) t += "\n\n" + payAsk(shop, o, details);
      }
      await say(o.customerId, t).catch(() => {});
      return `Customer told: total ${money(shop, o.total)}`;
    }
    return `Website order: call ${o.name} on ${o.phone} — total ${money(shop, o.total)}`;
  }

  async function issueInvoiceNo(o) {
    if (o.invoiceNo) return;
    o.invoiceNo = Number(await KV.get("inv")) || 1;
    await KV.put("inv", String(o.invoiceNo + 1));
    o.invoicedAt = new Date().toISOString();
  }

  // Sends the E-Invoice straight to the customer's Telegram chat (and a copy to the team).
  // why: "confirm" (UNPAID until paid), "paid", "card", "update" (serial number changed).
  async function sendInvoiceToCustomer(shop, o, why) {
    await issueInvoiceNo(o);
    await putOrder(o);
    const no = String(o.invoiceNo).padStart(6, "0");
    const url = invoiceUrl(shop, o, WEBAPP_URL);
    const extra = url.length <= 2e3 ? { reply_markup: { inline_keyboard: [[{ text: "🧾 View E-Invoice", url }]] } } : {};
    const extraCust = url.length <= 2e3 ? { reply_markup: { inline_keyboard: [[{ text: tr(o, "🧾 View E-Invoice", "🧾 មើលវិក្កយបត្រ (E-Invoice)"), url }]] } } : {};
    const state = o.paid ? "PAID" : "UNPAID";
    const head = {
      confirm: `✅ Your order <b>#${o.id}</b> is confirmed. We're preparing it now.`,
      paid: `💳 Payment received for order <b>#${o.id}</b>. Thank you!`,
      card: `💳 Thank you for your card payment for order <b>#${o.id}</b>.`,
      update: `🧾 Your E-Invoice for order <b>#${o.id}</b> was updated.`
    }[why] || "";
    const headKm = {
      confirm: `✅ ការកម្មង់ <b>#${o.id}</b> របស់អ្នកត្រូវបានបញ្ជាក់។ យើងកំពុងរៀបចំទំនិញឥឡូវនេះ។`,
      paid: `💳 យើងបានទទួលការបង់ប្រាក់សម្រាប់ការកម្មង់ <b>#${o.id}</b>។ អរគុណ!`,
      card: `💳 អរគុណសម្រាប់ការបង់ប្រាក់តាមកាតសម្រាប់ការកម្មង់ <b>#${o.id}</b>។`,
      update: `🧾 វិក្កយបត្រ (E-Invoice) សម្រាប់ការកម្មង់ <b>#${o.id}</b> ត្រូវបានកែប្រែ។`
    }[why] || "";
    const custText = isKm(o)
      ? `${headKm}\n\n🧾 <b>វិក្កយបត្រ #${no}</b> — សរុប <b>${money(shop, o.total)}</b> · ${o.paid ? "បានបង់ប្រាក់ (PAID)" : "មិនទាន់បង់ (UNPAID)"}\nចុចខាងក្រោម ដើម្បីមើល ឬរក្សាទុកវិក្កយបត្រ។`
      : `${head}\n\n🧾 <b>E-Invoice #${no}</b> — Total <b>${money(shop, o.total)}</b> · ${state}\nTap below to view or save your invoice.`;
    let sentToCustomer = false;
    if (o.customerId) {
      sentToCustomer = await say(o.customerId, custText, extraCust).then(() => true, () => false);
    }
    const staffNote = sentToCustomer ? "was sent to the customer ✅"
      : o.customerId ? "could not be sent (customer blocked the bot?) — please forward it"
      : "— website order: forward this invoice to the customer";
    await notifyStaff((c) => say(c, `🧾 E-Invoice <b>#${no}</b> (${state}) for order <b>#${o.id}</b> (${money(shop, o.total)}) ${staffNote}.`, extra));
  }

  // Stock (needs the STOCK service binding to np-shop-admin, entrypoint StockService):
  // items leave stock once, when the order is confirmed, paid or shipped, and go back if it's cancelled.
  async function syncStock(o) {
    const sold = o.paid || ["confirmed", "shipped", "delivered"].includes(o.status);
    if (sold && !o.stockTaken) return moveStock(o, -1);
    if (o.status === "cancelled" && o.stockTaken) return moveStock(o, 1);
  }
  async function moveStock(o, sign) {
    if (!env.STOCK || typeof env.STOCK.adjust !== "function") return;
    try {
      const res = await env.STOCK.adjust(o.lines.map((l) => ({ id: l.id, delta: sign * l.qty })), `Stock ${sign < 0 ? "sold" : "returned"}: order #${o.id}`);
      o.stockTaken = sign < 0;
      const out = (res || []).filter((r) => r.stock === 0).map((r) => r.name);
      addLog(o, sign < 0 ? "📦 Stock updated" + (out.length ? ` — SOLD OUT: ${out.join(", ")}` : "") : "📦 Stock put back", "Shop");
    } catch (e) {
      console.log("Stock update failed: " + e.message);
      addLog(o, "⚠️ Stock not updated — please change it in admin", "Shop");
    }
    await putOrder(o);
  }

  async function markPaid(shop, o, where, user) {
    o.paid = true;
    if (o.status === "new") o.status = "confirmed";
    o.paidAt = new Date().toISOString();
    addLog(o, `💰 Payment received ${money(shop, o.total)}`, user);
    await syncStock(o);
    await sendInvoiceToCustomer(shop, o, "paid");
    await refreshStaff(shop, o, where);
  }

  const canManage = (q) => String(q.from.id) === SELLER_CHAT_ID || !!ORDER_GROUP_ID && !!q.message && String(q.message.chat.id) === ORDER_GROUP_ID;
  const parseFee = (s) => {
    const m = String(s || "").replace(",", ".").match(/^\s*\$?\s*(\d{1,4}(?:\.\d{1,2})?)\s*\$?\s*$/);
    return m ? Number(m[1]) : null;
  };

  async function askReply(askChat, text, placeholder, data) {
    const ask = await say(askChat, text, { reply_markup: { force_reply: true, selective: true, input_field_placeholder: placeholder } });
    await KV.put(`ask:${askChat}:${ask.message_id}`, JSON.stringify(data), { expirationTtl: 86400 });
  }

  async function onCallback(q) {
    const [kind, id, st] = String(q.data || "").split(":");
    const answer = (text) => api("answerCallbackQuery", { callback_query_id: q.id, text });
    if (!canManage(q) || !["st", "df", "dv", "do", "bk", "pd", "dc", "dz", "dx", "sn", "sx"].includes(kind))
      return answer("Only the shop team can do that.");
    const o = await getOrder(id);
    if (!o) return answer("Order not found.");
    const shop = await loadShop();
    const here = q.message ? { chat: q.message.chat.id, message_id: q.message.message_id } : null;
    const editKeys = (markup) => here ? api("editMessageReplyMarkup", { chat_id: here.chat, message_id: here.message_id, reply_markup: markup }).catch(() => {}) : null;
    const shown = q.message && (q.message.text || q.message.caption || "");
    if (shown && o.phone && !shown.includes(o.phone)) {
      await editKeys({ inline_keyboard: [] });
      return answer("This message is out of date. Send /orders to see current orders.");
    }
    if (here && !(o.msgs || []).some((m) => String(m.chat) === String(here.chat) && m.message_id === here.message_id)) {
      rememberMsg(o, here.chat, here.message_id);
      await putOrder(o);
    }
    const askChat = here ? here.chat : q.from.id;
    if (["df", "dv", "do"].includes(kind) && ["cancelled", "delivered"].includes(o.status)) {
      await editKeys(sellerButtons(o));
      return answer(`Order #${o.id} is ${o.status} — the delivery fee can't be changed.`);
    }
    if (kind === "sn" || kind === "sx") {
      if (o.status === "cancelled") return answer(`Order #${o.id} was cancelled.`);
      if (kind === "sn" && o.lines.length > 1) {
        await editKeys(snButtons(o));
        return answer("Choose the item");
      }
      const idx = kind === "sx" ? Number(st) : 0;
      const l = o.lines[idx];
      if (!l) return answer("Item not found.");
      if (kind === "sx") await editKeys(sellerButtons(o));
      await askReply(askChat,
        `🔢 Reply to this message with the <b>serial number</b> for order <b>#${o.id}</b>, item ${idx + 1}: <b>${esc(lineName(l))}</b>` +
        (l.qty > 1 ? ` (× ${l.qty} — put all serial numbers, separated by commas)` : "") +
        `.\nYou can add where it comes from too, e.g. <code>5K1234567 · Garmin official, Malaysia</code>` +
        (l.sn ? `\nNow: <code>${esc(l.sn)}</code> — reply <code>-</code> to remove it.` : ""),
        "Serial number", { id: o.id, where: here, kind: "sn", idx });
      return answer("Type the serial number as a reply");
    }
    if (["dc", "dz", "dx"].includes(kind)) {
      if (o.paid || ["cancelled", "delivered"].includes(o.status))
        return answer(`Order #${o.id} is ${o.paid ? "already paid" : o.status} — the discount can't be changed.`);
      if (kind === "dc") {
        await editKeys(discButtons(shop, o));
        return answer("Choose the discount");
      }
      if (kind === "dz") {
        const amt = Number(st) / 100;
        if (!Number.isFinite(amt) || amt < 0) return answer("That discount isn't valid.");
        return answer(await setDiscount(shop, o, amt, here, q.from));
      }
      await askReply(askChat, `🏷 Reply to this message with the discount for order <b>#${o.id}</b> in $ (for example <code>15</code>).`, "Discount in $, e.g. 15", { id: o.id, where: here, kind: "disc" });
      return answer("Type the discount as a reply");
    }
    if (kind === "pd") {
      if (o.paid) return answer(`Order #${o.id} is already marked paid.`);
      if (o.status === "cancelled") return answer(`Order #${o.id} was cancelled.`);
      if (o.delivery == null) return answer("Set the delivery fee first (tap Free for pick-up), then tap Payment received.");
      await markPaid(shop, o, here, q.from);
      return answer(`Order #${o.id} paid — E-Invoice sent.`);
    }
    if (kind === "df" || kind === "bk") {
      await editKeys(kind === "df" ? feeButtons(shop, o) : sellerButtons(o));
      return answer(kind === "df" ? "Choose the delivery fee" : "");
    }
    if (kind === "dv") {
      const fee = Number(st) / 100;
      if (!Number.isFinite(fee) || fee < 0) return answer("That fee isn't valid.");
      return answer(await setFee(shop, o, fee, here, q.from));
    }
    if (kind === "do") {
      await askReply(askChat, `✏️ Reply to this message with the delivery fee for order <b>#${o.id}</b> (for example <code>1.75</code>).`, "Delivery fee, e.g. 1.75", { id: o.id, where: here });
      return answer("Type the fee as a reply");
    }
    if (!STATUS[st]) return answer("Only the shop team can do that.");
    if (st === "confirmed" && o.delivery == null) return answer("Set the delivery fee first (tap Free for pick-up), then Confirm — the E-Invoice needs the final total.");
    if (st === o.status) return answer(`Order #${o.id} is already ${STATUS[st]}.`);
    const wasNew = o.status === "new";
    o.status = st;
    addLog(o, STATUS[st], q.from);
    await putOrder(o);
    await syncStock(o);
    await answer(`Order #${o.id}: ${STATUS[st]}`);
    if (st === "confirmed" && wasNew) {
      await sendInvoiceToCustomer(shop, o, "confirm");
      await refreshStaff(shop, o, here);
      return;
    }
    await refreshStaff(shop, o, here);
    const msg = {
      confirmed: `✅ Your order #${o.id} is confirmed. We're preparing it now.`,
      shipped: `🚚 Your order #${o.id} is on the way!`,
      delivered: `📦 Your order #${o.id} was delivered. Enjoy, and thanks for shopping with us!`,
      cancelled: `❌ Your order #${o.id} was cancelled. Message us here if you have questions.`
    }[st];
    const msgKm = {
      confirmed: `✅ ការកម្មង់ #${o.id} របស់អ្នកត្រូវបានបញ្ជាក់។ យើងកំពុងរៀបចំទំនិញឥឡូវនេះ។`,
      shipped: `🚚 ការកម្មង់ #${o.id} របស់អ្នកកំពុងដឹកជញ្ជូនមក!`,
      delivered: `📦 ការកម្មង់ #${o.id} របស់អ្នកបានប្រគល់ជូនហើយ។ អរគុណដែលបានទិញទំនិញជាមួយយើង!`,
      cancelled: `❌ ការកម្មង់ #${o.id} របស់អ្នកត្រូវបានលុបចោល។ សូមផ្ញើសារមកទីនេះ ប្រសិនបើមានសំណួរ។`
    }[st];
    if (msg && o.customerId) await say(o.customerId, isKm(o) ? msgKm : msg).catch(() => {});
  }

  async function onPreCheckout(q) {
    const o = await getOrder(q.invoice_payload);
    const ok = !!o && !o.paid && o.status !== "cancelled" && Math.round(o.total * 100) === q.total_amount;
    await api("answerPreCheckoutQuery", ok ? { pre_checkout_query_id: q.id, ok: true }
      : { pre_checkout_query_id: q.id, ok: false, error_message: "This order can't be paid anymore. Please place a new order." });
  }

  async function onUpdate(u) {
    if (u.message) return onMessage(u.message);
    if (u.callback_query) return onCallback(u.callback_query);
    if (u.pre_checkout_query) return onPreCheckout(u.pre_checkout_query);
  }

  async function onWebOrder(body, ip) {
    if (body && body.website) return { status: 200, data: { ok: true, id: 0 } };
    const rlKey = "rl:" + ip;
    const used = Number(await KV.get(rlKey)) || 0;
    if (used >= WEB_LIMIT) return { status: 429, data: { ok: false, error: "Too many orders from this device. Please wait a few minutes or contact us." } };
    const shop = await loadShop();
    const res = buildOrder(shop, body, false);
    if (res.error) return { status: 400, data: { ok: false, error: res.error } };
    await KV.put(rlKey, String(used + 1), { expirationTtl: WEB_WINDOW });
    const o = { id: await newOrderId(), ...res.order, source: "web", customerId: null, createdAt: new Date().toISOString() };
    await putOrder(o);
    await postToStaff(shop, o, "🌐 <b>New website order!</b>");
    return { status: 200, data: { ok: true, id: o.id, total: o.total, pay: o.pay, deliveryPending: o.delivery == null, bank: o.pay === "transfer" ? bankText(shop, false) : "" } };
  }

  return { api, onUpdate, onWebOrder, onMessage, onCallback, dailyReport, sendReport };
}

export default {
  // Cron trigger (Cloudflare → np-shop-bot → Settings → Trigger events): "0 15 * * *" = 10 PM Cambodia time.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(makeApp(env).dailyReport(event.scheduledTime || Date.now()).catch((e) => console.log("Daily report failed: " + e.message)));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    const app = makeApp(env);
    const site = (env.WEBAPP_URL || "").match(/^https?:\/\/[^/]+/);
    const cors = { "Access-Control-Allow-Origin": site ? site[0] : "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
    if (url.pathname === "/telegram" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET)
        return new Response("forbidden", { status: 403 });
      try {
        await app.onUpdate(await request.json());
      } catch (e) {
        console.log("Update failed: " + e.message);
      }
      return new Response("ok");
    }
    if (url.pathname === "/api/order") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (request.method !== "POST") return json({ ok: false, error: "Use POST" }, 405, cors);
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "Your order couldn't be read. Please try again." }, 400, cors);
      }
      try {
        const r = await app.onWebOrder(body, request.headers.get("CF-Connecting-IP") || "unknown");
        return json(r.data, r.status, cors);
      } catch (e) {
        console.log("Web order failed: " + e.message);
        return json({ ok: false, error: "We couldn't take your order right now. Please try again or contact us." }, 500, cors);
      }
    }
    if (url.pathname === "/setup") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("key") !== env.WEBHOOK_SECRET)
        return new Response("Wrong or missing key.", { status: 403 });
      try {
        const me = await app.api("getMe");
        const hook = await app.api("getWebhookInfo");
        const target = url.origin + "/telegram";
        if (hook.url && hook.url !== target && url.searchParams.get("force") !== "1") {
          return json({ ok: false, bot: "@" + me.username, problem: `This bot is already connected to another service (${new URL(hook.url).host}). Connecting the shop would disconnect it. Use a separate bot, or add &force=1 to take it over.` });
        }
        await app.api("setWebhook", { url: target, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "callback_query", "pre_checkout_query"] });
        await app.api("setMyCommands", { commands: [{ command: "start", description: "Open the shop" }, { command: "myid", description: "Show my chat ID" }] });
        return json({ ok: true, bot: "@" + me.username, webhook: target, ordersGoTo: env.ORDER_GROUP_ID || "(not set)", websiteOrders: url.origin + "/api/order" });
      } catch (e) {
        return json({ ok: false, error: e.message }, 500);
      }
    }
    return new Response("Shop bot is running.", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
};

export { buildOrder, makeApp, orderDate, orderText, reportRange, salesDay, summarize, reportWorkbook, reportText };
