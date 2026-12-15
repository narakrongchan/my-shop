/* English / Khmer switch for the shop.
   Works on the finished page: every text the shop shows is looked up here and
   swapped for Khmer when the customer picks ខ្មែរ. Product names, prices and
   descriptions stay as written in the admin page. */
(function(){
const KEY = "shop-lang";
let lang = "en";
try { lang = localStorage.getItem(KEY) === "km" ? "km" : "en"; } catch {}
window.shopLang = lang;
document.documentElement.lang = lang;

const KM = {
  // Header, contact panel, catalog
  "Loading products…": "កំពុងផ្ទុកទំនិញ…",
  "Shop by brand": "ទិញតាមម៉ាក",
  "All brands": "ម៉ាកទាំងអស់",
  "All": "ទាំងអស់",
  "🔥 Hot deals": "🔥 ប្រូម៉ូសិនពិសេស",
  "See all ›": "មើលទាំងអស់ ›",
  "Limited-time prices · while stock lasts": "តម្លៃពិសេសមានរយៈពេលកំណត់ · ក្នុងពេលស្តុកនៅមាន",
  "Browse all products": "មើលផលិតផលទាំងអស់",
  "Filter by brand": "ច្រោះតាមម៉ាក",
  "No products here yet.": "មិនទាន់មានទំនិញនៅទីនេះទេ។",
  "The product list couldn't load. Close the shop and open it again.": "មិនអាចផ្ទុកបញ្ជីទំនិញបានទេ។ សូមបិទហាង ហើយបើកម្តងទៀត។",
  "Related products": "ទំនិញពាក់ព័ន្ធ",
  "Sold out": "អស់ពីស្តុក",
  "Used": "មួយទឹក",
  "♻️ Second hand": "♻️ មួយទឹក",
  "Promotion": "ប្រូម៉ូសិន",
  "Shop now": "ទិញឥឡូវនេះ",
  "Shop now ›": "ទិញឥឡូវនេះ ›",
  "About us": "អំពីយើង",
  "Contact and shop details": "ទំនាក់ទំនង និងព័ត៌មានហាង",
  "Call us": "ទូរស័ព្ទមកយើង",
  "Visit our page": "មើលទំព័ររបស់យើង",
  "Find us": "ទីតាំងហាង",
  "Find us · Open in Google Maps ›": "ទីតាំងហាង · បើកក្នុង Google Maps ›",
  "Opening hours": "ម៉ោងបើក",
  "Mon – Sat · 8:00 – 17:00": "ច័ន្ទ – សៅរ៍ · 8:00 – 17:00",
  "Survey equipment & Garmin watches": "ឧបករណ៍វាស់វែង និងនាឡិកា Garmin",
  "Smart Watch": "នាឡិកាឆ្លាតវៃ",
  "Survey Equipment": "ឧបករណ៍វាស់វែង",
  "Accessories": "គ្រឿងបន្សំ",
  "Handheld": "ឧបករណ៍កាន់ដៃ",
  "Previous photo": "រូបមុន",
  "Next photo": "រូបបន្ទាប់",
  "Choose an option to see the part number": "សូមជ្រើសរើសជម្រើស ដើម្បីមើលលេខកូដ",
  "Added to cart · View order ›": "បានដាក់ក្នុងកន្ត្រក · មើលការកម្មង់ ›",
  "Back to shop": "ត្រឡប់ទៅហាង",
  "You're viewing the shop outside Telegram. Orders can only be placed from inside the bot.": "អ្នកកំពុងមើលហាងនៅក្រៅ Telegram។",
  // Order summary
  "Order summary": "សង្ខេបការកម្មង់",
  "Total items": "ទំនិញសរុប",
  "⊕ Add more items": "⊕ បន្ថែមទំនិញ",
  "Add one": "បន្ថែមមួយ",
  "Remove one": "ដកមួយ",
  "Customer details": "ព័ត៌មានអតិថិជន",
  "Name *": "ឈ្មោះ *",
  "Phone number *": "លេខទូរស័ព្ទ *",
  "Email (optional)": "អ៊ីមែល (មិនចាំបាច់)",
  "Note / remark": "កំណត់សម្គាល់",
  "Address *": "អាសយដ្ឋាន *",
  "Delivery location": "ទីតាំងដឹកជញ្ជូន",
  "⊕ Add location": "⊕ បន្ថែមទីតាំង",
  "Change": "ប្តូរ",
  "Delivery option": "ជម្រើសដឹកជញ្ជូន",
  "Payment method": "វិធីបង់ប្រាក់",
  "Payment summary": "សង្ខេបការបង់ប្រាក់",
  "Grand total": "សរុបរួម",
  "Items": "ទំនិញ",
  "Total": "សរុប",
  "Delivery": "ថ្លៃដឹកជញ្ជូន",
  "We\u2019ll confirm": "យើងនឹងបញ្ជាក់",
  "Phnom Penh": "ភ្នំពេញ",
  "Delivery inside Phnom Penh": "ដឹកជញ្ជូនក្នុងភ្នំពេញ",
  "Province": "ខេត្ត",
  "Fee depends on the province": "ថ្លៃដឹកអាស្រ័យលើខេត្ត",
  "Depends on province": "អាស្រ័យលើខេត្ត",
  "Choose your province": "ជ្រើសរើសខេត្តរបស់អ្នក",
  "Choose your province…": "ជ្រើសរើសខេត្តរបស់អ្នក…",
  "We'll confirm the delivery fee after checking your address or map pin.": "យើងនឹងបញ្ជាក់ថ្លៃដឹកជញ្ជូន បន្ទាប់ពីពិនិត្យអាសយដ្ឋាន ឬទីតាំងរបស់អ្នក។",
  "Delivery fee depends on your location. We'll confirm it after checking your address or map pin.": "ថ្លៃដឹកជញ្ជូនអាស្រ័យលើទីតាំងរបស់អ្នក។ យើងនឹងបញ្ជាក់ បន្ទាប់ពីពិនិត្យអាសយដ្ឋាន ឬទីតាំងរបស់អ្នក។",
  "Bank Transfer": "ផ្ទេរតាមធនាគារ",
  "Pay to our bank account, then send the receipt": "បង់ចូលគណនីធនាគាររបស់យើង រួចផ្ញើបង្កាន់ដៃ",
  "Cash on Delivery": "បង់ប្រាក់ពេលទទួលទំនិញ",
  "Pay in cash when your order arrives": "បង់សាច់ប្រាក់ ពេលទំនិញមកដល់",
  "Card in Telegram": "កាតក្នុង Telegram",
  "Pay securely by card inside Telegram": "បង់ដោយកាត ដោយសុវត្ថិភាពក្នុង Telegram",
  "We send the bank details in chat": "យើងនឹងផ្ញើព័ត៌មានធនាគារក្នុងឆាត",
  "Copy": "ចម្លង",
  "Copied ✓": "បានចម្លង ✓",
  "Please enter your name.": "សូមបញ្ចូលឈ្មោះរបស់អ្នក។",
  "Please enter a phone number we can call, for example +855 12 345 678.": "សូមបញ្ចូលលេខទូរស័ព្ទដែលយើងអាចហៅបាន ឧទាហរណ៍ +855 12 345 678។",
  "That email address doesn't look right. Fix it or leave it empty.": "អ៊ីមែលនេះមិនត្រឹមត្រូវ។ សូមកែ ឬទុកឲ្យទទេ។",
  "Please enter your delivery address or add your location on the map.": "សូមបញ្ចូលអាសយដ្ឋាន ឬបន្ថែមទីតាំងលើផែនទី។",
  "Please choose your province for delivery.": "សូមជ្រើសរើសខេត្តសម្រាប់ការដឹកជញ្ជូន។",
  "Sending your order…": "កំពុងផ្ញើការកម្មង់…",
  "No connection. Check your internet and try again.": "គ្មានអ៊ីនធឺណិត។ សូមពិនិត្យ ហើយព្យាយាមម្តងទៀត។",
  "We couldn't take your order right now. Please try again.": "ពេលនេះយើងមិនអាចទទួលការកម្មង់បានទេ។ សូមព្យាយាមម្តងទៀត។",
  "Preview only: this order was not sent. Open the shop from your Telegram bot to place real orders.": "នេះជាការមើលសាកល្បងប៉ុណ្ណោះ៖ ការកម្មង់មិនត្រូវបានផ្ញើទេ។",
  // Location window
  "Location": "ទីតាំង",
  "Delivery address": "អាសយដ្ឋានដឹកជញ្ជូន",
  "🔍 Search a place or street": "🔍 ស្វែងរកទីកន្លែង ឬផ្លូវ",
  "Tap the map to place the pin": "ចុចលើផែនទី ដើម្បីដាក់ទីតាំង",
  "◎ Use my location": "◎ ប្រើទីតាំងរបស់ខ្ញុំ",
  "Save as": "រក្សាទុកជា",
  "Label (e.g. Home, Work, Mom's house)": "ឈ្មោះ (ឧ. ផ្ទះ, កន្លែងធ្វើការ)",
  "Save": "រក្សាទុក",
  "Home": "ផ្ទះ",
  "Work": "កន្លែងធ្វើការ",
  "Close": "បិទ",
  "Back": "ត្រឡប់",
  "The map couldn't load. Check your connection and try again.": "មិនអាចបើកផែនទីបានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយព្យាយាមម្តងទៀត។",
  "No places found. Try another name, or tap the map.": "រកមិនឃើញទីកន្លែងទេ។ សូមសាកឈ្មោះផ្សេង ឬចុចលើផែនទី។",
  "Search isn't available right now. Tap the map to place the pin.": "មិនអាចស្វែងរកបានពេលនេះទេ។ សូមចុចលើផែនទី។",
  "Your phone didn't share a location. Tap the map instead.": "ទូរស័ព្ទរបស់អ្នកមិនបានចែករំលែកទីតាំងទេ។ សូមចុចលើផែនទីជំនួសវិញ។",
  "Location access was blocked. Tap the map to place the pin instead.": "ការចូលប្រើទីតាំងត្រូវបានបិទ។ សូមចុចលើផែនទីជំនួសវិញ។",
  "Tap the map to place the pin first.": "សូមចុចលើផែនទី ដើម្បីដាក់ទីតាំងជាមុនសិន។",
  // Provinces
  "Banteay Meanchey": "បន្ទាយមានជ័យ", "Battambang": "បាត់ដំបង", "Kampong Cham": "កំពង់ចាម", "Kampong Chhnang": "កំពង់ឆ្នាំង",
  "Kampong Speu": "កំពង់ស្ពឺ", "Kampong Thom": "កំពង់ធំ", "Kampot": "កំពត", "Kandal": "កណ្តាល", "Kep": "កែប", "Koh Kong": "កោះកុង",
  "Kratie": "ក្រចេះ", "Mondulkiri": "មណ្ឌលគិរី", "Oddar Meanchey": "ឧត្តរមានជ័យ", "Pailin": "ប៉ៃលិន", "Preah Sihanouk": "ព្រះសីហនុ",
  "Preah Vihear": "ព្រះវិហារ", "Prey Veng": "ព្រៃវែង", "Pursat": "ពោធិ៍សាត់", "Ratanakiri": "រតនគិរី", "Siem Reap": "សៀមរាប",
  "Stung Treng": "ស្ទឹងត្រែង", "Svay Rieng": "ស្វាយរៀង", "Takeo": "តាកែវ", "Tbong Khmum": "ត្បូងឃ្មុំ"
};
const tr = s => KM[s] || null;
const RULES = [
  [/^Add to cart · (.+)$/, m => "ដាក់ក្នុងកន្ត្រក · " + m[1]],
  [/^View order · (.+)$/, m => "មើលការកម្មង់ · " + m[1]],
  [/^Place Order · (.+?)( \+ delivery)?$/i, m => "កម្មង់ · " + m[1] + (m[2] ? " + ថ្លៃដឹក" : "")],
  [/^Part No\. (.+)$/, m => "លេខកូដ " + m[1]],
  [/^Part Number: (.+)$/, m => "លេខកូដ៖ " + m[1]],
  [/^Subtotal \((.+)\)$/, m => "សរុបរង (" + m[1] + ")"],
  [/^Delivery \((.+)\)$/, m => "ថ្លៃដឹកជញ្ជូន (" + (km(m[1]) || m[1]) + ")"],
  [/^Province: (.+)$/, m => "ខេត្ត៖ " + (tr(m[1]) || m[1])],
  [/^(Telegram|Facebook) · (.+)$/, m => m[1] + " · " + (tr(m[2]) || m[2])],
  [/^Save (\$[\d.,]+)$/, m => "សន្សំ " + m[1]],
  [/^♻️ Second hand · (.+)$/, m => "♻️ មួយទឹក · " + m[1]],
  [/^Please choose (.+)\.$/, m => "សូមជ្រើសរើស " + m[1] + "។"],
  [/^Thank you, (.+)!$/, m => "សូមអរគុណ " + m[1] + "!"],
  [/^(Order #\d+ · .+?)( \+ delivery)?$/, m => m[1].replace("Order", "ការកម្មង់") + (m[2] ? " + ថ្លៃដឹក" : "")],
  [/^We'll call you on (.+) to confirm the delivery fee and the final total to transfer to the account below \(reference #(\d+)\)\.$/,
    m => "យើងនឹងទូរស័ព្ទទៅលេខ " + m[1] + " ដើម្បីបញ្ជាក់ថ្លៃដឹកជញ្ជូន និងចំនួនសរុបដែលត្រូវផ្ទេរទៅគណនីខាងក្រោម (លេខយោង #" + m[2] + ")។"],
  [/^We'll call you on (.+) to confirm the delivery fee for your location\.$/, m => "យើងនឹងទូរស័ព្ទទៅលេខ " + m[1] + " ដើម្បីបញ្ជាក់ថ្លៃដឹកជញ្ជូនតាមទីតាំងរបស់អ្នក។"],
  [/^We'll call you on (.+) to confirm your delivery\.$/, m => "យើងនឹងទូរស័ព្ទទៅលេខ " + m[1] + " ដើម្បីបញ្ជាក់ការដឹកជញ្ជូន។"],
  [/^Please transfer the total to the account below and add #(\d+) as the reference\.$/, m => "សូមផ្ទេរចំនួនសរុបទៅគណនីខាងក្រោម ហើយដាក់ #" + m[1] + " ជាលេខយោង។"],
  [/^(\$[\d.,]+) \+ delivery$/, m => m[1] + " + ថ្លៃដឹក"],
  [/^Only (\d+) left in stock$/, m => "នៅសល់តែ " + m[1] + " ក្នុងស្តុកប៉ុណ្ណោះ"],
  [/^Only (\d+) left$/, m => "នៅសល់តែ " + m[1] + " ប៉ុណ្ណោះ"],
  [/^(\d+) in stock$/, m => "មានក្នុងស្តុក " + m[1]],
  [/^All (.+)$/, m => "ទាំងអស់ · " + (tr(m[1]) || m[1])]
];
function km(s){
  if (!s) return null;
  const t = s.trim(); if (!t) return null;
  let out = tr(t);
  if (!out) for (const [re, fn] of RULES){ const m = t.match(re); if (m){ out = fn(m); break; } }
  return out ? s.replace(t, out) : null;
}
window.shopT = s => lang === "km" ? (km(s) || s) : s;

const fl = document.createElement("link");
fl.rel = "stylesheet"; fl.href = "https://fonts.googleapis.com/css2?family=Noto+Sans+Khmer:wght@400;600;700&display=swap";
document.head.appendChild(fl);
const css = document.createElement("style");
css.textContent = ".langsw{position:fixed;top:10px;right:10px;z-index:9;display:flex;padding:3px;gap:2px;border-radius:999px;background:var(--bg,#fff);border:1px solid rgba(0,0,0,.15);box-shadow:0 2px 10px rgba(0,0,0,.15)}" +
  ".langsw button{display:flex;align-items:center;gap:6px;border:0;border-radius:999px;padding:7px 12px 7px 8px;min-height:38px;background:transparent;color:var(--fg,#111);font:600 15px/1 system-ui,'Noto Sans Khmer',sans-serif;cursor:pointer}" +
  ".langsw button.on{background:#111;color:#fff}" +
  "header#top{padding-right:200px}" +
  ".langsw svg{width:26px;height:17px;border-radius:3px;flex:none;box-shadow:0 0 0 1px rgba(0,0,0,.12)}";
document.head.appendChild(css);
const FLAG_KH = '<svg viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" fill="#032EA1"/><rect y="5" width="30" height="10" fill="#E00025"/><g fill="#fff"><rect x="7.5" y="12.6" width="15" height="1.1"/><path d="M13.6 12.6 14.3 7.6 15 6.2 15.7 7.6 16.4 12.6z"/><path d="M10.6 12.6 11.1 9 11.6 8 12.1 9 12.6 12.6z"/><path d="M17.4 12.6 17.9 9 18.4 8 18.9 9 19.4 12.6z"/><path d="M8.4 12.6 8.8 10.2 9.2 9.6 9.6 10.2 10 12.6z"/><path d="M20 12.6 20.4 10.2 20.8 9.6 21.2 10.2 21.6 12.6z"/></g></svg>';
const FLAG_EN = '<svg viewBox="0 0 60 40" aria-hidden="true" preserveAspectRatio="none"><rect width="60" height="40" fill="#012169"/><path d="M0 0 60 40M60 0 0 40" stroke="#fff" stroke-width="8"/><path d="M0 0 60 40M60 0 0 40" stroke="#C8102E" stroke-width="3"/><path d="M30 0v40M0 20h60" stroke="#fff" stroke-width="12"/><path d="M30 0v40M0 20h60" stroke="#C8102E" stroke-width="7"/></svg>';

// Language switch (top right): ខ្មែរ | EN, the current one is dark.
function addSwitch(){
  if (document.getElementById("langBtn")) return;
  const box = document.createElement("div");
  box.id = "langBtn"; box.className = "langsw"; box.setAttribute("role", "group"); box.setAttribute("aria-label", "Language / ភាសា");
  [["km", FLAG_KH, "ខ្មែរ"], ["en", FLAG_EN, "EN"]].forEach(([code, flag, label]) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = code === lang ? "on" : ""; b.setAttribute("aria-pressed", code === lang ? "true" : "false");
    b.innerHTML = flag; b.appendChild(document.createTextNode(label));
    b.onclick = () => { if (code === lang) return; try { localStorage.setItem(KEY, code); } catch {} location.reload(); };
    box.appendChild(b);
  });
  document.body.appendChild(box);
}

if (lang !== "km"){
  document.addEventListener("DOMContentLoaded", addSwitch);
  return;
}

// Khmer needs its own font and no letter-spacing, or the vowels fall apart.
const kcss = document.createElement("style");
kcss.textContent = "html[lang=km] body,html[lang=km] button,html[lang=km] input,html[lang=km] textarea,html[lang=km] select{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans Khmer','Khmer OS',sans-serif}html[lang=km] *{letter-spacing:0!important}";
document.head.appendChild(kcss);

function fixNode(n){
  if (n.nodeType === 3){
    const v = km(n.nodeValue); if (v != null && v !== n.nodeValue) n.nodeValue = v;
    return;
  }
  if (n.nodeType !== 1 || n.id === "langBtn" || n.tagName === "SCRIPT" || n.tagName === "STYLE") return;
  for (const a of ["placeholder", "aria-label", "title"]){
    const v = n.getAttribute(a); if (v){ const k = km(v); if (k != null && k !== v) n.setAttribute(a, k); }
  }
  if (n.tagName === "INPUT" || n.tagName === "TEXTAREA") return;
  for (const c of n.childNodes) fixNode(c);
}
function start(){
  addSwitch();
  fixNode(document.body);
  new MutationObserver(list => {
    for (const m of list){
      if (m.type === "characterData") fixNode(m.target);
      else if (m.type === "attributes") fixNode(m.target);
      else m.addedNodes.forEach(fixNode);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["placeholder", "aria-label", "title"] });
  document.title = km(document.title) || document.title;
}
document.addEventListener("DOMContentLoaded", start);

// Telegram's own bottom button and pop-ups sit outside the page, so translate them too.
const tg = window.Telegram && Telegram.WebApp;
if (tg){
  const mb = tg.MainButton;
  const sp = mb.setParams.bind(mb), st = mb.setText.bind(mb);
  mb.setParams = p => sp(p && p.text ? { ...p, text: km(p.text) || p.text } : p);
  mb.setText = t => st(km(t) || t);
  for (const f of ["showAlert", "showConfirm"]){
    if (typeof tg[f] === "function"){ const o = tg[f].bind(tg); tg[f] = (msg, cb) => o(km(msg) || msg, cb); }
  }
}
})();
