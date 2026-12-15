// NP-Shop Telegram bot ("NP Sales Assistant") — Cloudflare Worker np-shop-bot.
// Settings in Cloudflare: BOT_TOKEN, WEBHOOK_SECRET (secrets), ORDER_GROUP_ID, SELLER_CHAT_ID,
// WEBAPP_URL, optional BANK_DETAILS / PAYMENT_PROVIDER_TOKEN, and the KV binding ORDERS.
const STATUS = { new: "🆕 New", confirmed: "✅ Confirmed", shipped: "🚚 On the way", delivered: "📦 Delivered", cancelled: "❌ Cancelled" };
const PAY_LABEL = { cod: "Cash on delivery", transfer: "Bank transfer", card: "Card in Telegram" };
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
    return { error: "Your cart was empty. Please add something and try again." };
  const lines = [];
  for (const it of data.items.slice(0, 50)) {
    const [id, qty, rawOpts] = Array.isArray(it) ? it : [];
    const p = shop.products.find((x) => x.id === id);
    if (!p) return { error: "One of the products is no longer available. Please open the shop again." };
    if (!p.inStock) return { error: `Sorry, ${p.name} just sold out. Please remove it and order again.` };
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) return { error: "A quantity in your order wasn't valid. Please try again." };
    const opts = {};
    const given = rawOpts && typeof rawOpts === "object" ? rawOpts : {};
    for (const [k, choices] of Object.entries(p.options || {})) {
      if (!Array.isArray(choices) || !choices.length) continue;
      if (!choices.includes(given[k])) return { error: `Please choose a ${k.toLowerCase()} for ${p.name} and order again.` };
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
  if (!name || !phone || !address) return { error: "Your name, phone number and address are needed to deliver the order." };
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
    paid: false
  } };
}

function orderText(shop, o, forSeller) {
  const rows = o.lines.map((l) => `• ${esc(lineName(l))} × ${l.qty} — ${money(shop, l.price * l.qty)}${l.was ? ` <s>${money(shop, l.was * l.qty)}</s>` : ""}` +
    (forSeller && l.sn ? `\n   🔢 <i>S/N: ${esc(l.sn)}</i>` : "")).join("\n");
  const pending = o.delivery == null;
  const when = orderDate(shop, o.createdAt);
  let t = `<b>Order #${o.id}</b> · ${STATUS[o.status]}${o.paid ? " · 💳 Paid" : ""}\n` +
    (when ? `🕒 ${when}\n` : "") +
    `\n${rows}\n` +
    (o.discount ? `Discount — −${money(shop, o.discount)}\n` : "") +
    (pending ? `Delivery — <i>to be confirmed (depends on location)</i>\n<b>Total — ${money(shop, o.total)} + delivery</b>\n`
      : `Delivery — ${money(shop, o.delivery)}\n<b>Total — ${money(shop, o.total)}</b>\n`) +
    `\nPayment: ${PAY_LABEL[o.pay]}\n`;
  if (forSeller) {
    t += `\n👤 ${esc(o.name)}\n📞 ${esc(o.phone)}\n`;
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
      await say(chat, `💳 Payment received for order #${o.id}. Thank you! We're preparing it now.`);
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
      return say(chat, "🧾 Thanks! We got your receipt and will confirm your order soon.");
    }
    return say(chat, `👋 Welcome to <b>${esc(shop.shopName)}</b>!\nTap <b>🛍 Open shop</b> below to browse and order.`, { reply_markup: shopKeyboard() });
  }

  async function onOrder(m, shop) {
    const chat = m.chat.id;
    const res = buildOrder(shop, m.web_app_data.data, !!CARD);
    if (res.error) return say(chat, "⚠️ " + esc(res.error), { reply_markup: shopKeyboard() });
    const o = { id: await newOrderId(), ...res.order, source: "telegram", customerId: chat, username: m.from && m.from.username || "", createdAt: new Date().toISOString() };
    await putOrder(o);
    await KV.put("cust:" + chat, String(o.id));
    await say(chat, "🎉 Thanks! We got your order.\n\n" + orderText(shop, o, false), { reply_markup: shopKeyboard() });
    if (o.delivery == null) {
      await say(chat, `🚚 We'll check your location and message you the delivery fee and final total for order <b>#${o.id}</b> shortly.`);
    } else if (o.pay === "card") {
      await sendCardInvoice(shop, o);
    } else if (o.pay === "transfer") {
      const details = bankText(shop);
      await say(chat, details ? `🏦 Please transfer <b>${money(shop, o.total)}</b> to:\n${details}\n\nAdd <b>#${o.id}</b> as the reference, then send a photo of the receipt here.`
        : `🏦 We'll send you the bank details for <b>${money(shop, o.total)}</b> shortly.`);
    }
    await postToStaff(shop, o, "🛒 <b>New order!</b>");
  }

  async function sendCardInvoice(shop, o) {
    const minor = (n) => Math.round(n * 100);
    const prices = o.lines.map((l) => ({ label: `${lineName(l)} × ${l.qty}`.slice(0, 64), amount: minor(l.price * l.qty) }));
    if (o.delivery) prices.push({ label: "Delivery", amount: minor(o.delivery) });
    await api("sendInvoice", {
      chat_id: o.customerId,
      title: `Order #${o.id}`,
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
      let t = `🚚 Delivery fee for order <b>#${o.id}</b>: <b>${o.delivery ? money(shop, o.delivery) : "free"}</b>\nYour total is <b>${money(shop, o.total)}</b>.`;
      if (o.pay === "transfer" && !o.paid) {
        const details = bankText(shop);
        if (details) t += `\n\n🏦 Please transfer <b>${money(shop, o.total)}</b> to:\n${details}\n\nAdd <b>#${o.id}</b> as the reference, then send a photo of the receipt here.`;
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
      let t = o.discount ? `🏷 Good news! A discount of <b>${money(shop, o.discount)}</b> was applied to order <b>#${o.id}</b>.\nYour new total is <b>${money(shop, o.total)}</b>${pending ? " + delivery" : ""}.`
        : `🏷 The discount on order <b>#${o.id}</b> was removed. Your total is <b>${money(shop, o.total)}</b>${pending ? " + delivery" : ""}.`;
      if (o.pay === "transfer" && !pending) {
        const details = bankText(shop);
        if (details) t += `\n\n🏦 Please transfer <b>${money(shop, o.total)}</b> to:\n${details}\n\nAdd <b>#${o.id}</b> as the reference, then send a photo of the receipt here.`;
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
    const state = o.paid ? "PAID" : "UNPAID";
    const head = {
      confirm: `✅ Your order <b>#${o.id}</b> is confirmed. We're preparing it now.`,
      paid: `💳 Payment received for order <b>#${o.id}</b>. Thank you!`,
      card: `💳 Thank you for your card payment for order <b>#${o.id}</b>.`,
      update: `🧾 Your E-Invoice for order <b>#${o.id}</b> was updated.`
    }[why] || "";
    let sentToCustomer = false;
    if (o.customerId) {
      sentToCustomer = await say(o.customerId, `${head}\n\n🧾 <b>E-Invoice #${no}</b> — Total <b>${money(shop, o.total)}</b> · ${state}\nTap below to view or save your invoice.`, extra).then(() => true, () => false);
    }
    const staffNote = sentToCustomer ? "was sent to the customer ✅"
      : o.customerId ? "could not be sent (customer blocked the bot?) — please forward it"
      : "— website order: forward this invoice to the customer";
    await notifyStaff((c) => say(c, `🧾 E-Invoice <b>#${no}</b> (${state}) for order <b>#${o.id}</b> (${money(shop, o.total)}) ${staffNote}.`, extra));
  }

  async function markPaid(shop, o, where, user) {
    o.paid = true;
    if (o.status === "new") o.status = "confirmed";
    o.paidAt = new Date().toISOString();
    addLog(o, `💰 Payment received ${money(shop, o.total)}`, user);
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
    if (msg && o.customerId) await say(o.customerId, msg).catch(() => {});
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

  return { api, onUpdate, onWebOrder, onMessage, onCallback };
}

export default {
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

export { buildOrder, makeApp, orderDate, orderText };
