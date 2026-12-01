const ordersList = document.getElementById("orders-list");
const orderDialog = document.getElementById("order-detail-dialog");
let orders = [];
let activeCategory = "unpaid";

const categoryFor = status => ({
    PENDING_PAYMENT: "unpaid", PAID: "toship", PROCESSING: "toship", received: "toship",
    SHIPPED: "transit", IN_TRANSIT: "transit", COMPLETED: "completed", DELIVERED: "completed"
}[status] || "other");
const labels = { PENDING_PAYMENT: "Menunggu pembayaran", PAID: "Sudah dibayar", PROCESSING: "Sedang diproses", received: "Sedang diproses", SHIPPED: "Dalam perjalanan", IN_TRANSIT: "Dalam perjalanan", COMPLETED: "Selesai", DELIVERED: "Terkirim" };
const money = value => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
const date = value => value ? new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(new Date(value)) : "—";
async function api(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...options });
    const result = (response.headers.get("content-type") || "").includes("application/json") ? await response.json() : {};
    if (!response.ok) throw new Error(result.error || "Permintaan tidak dapat diproses.");
    return result;
}
function productSummary(order) { return order.items.map(item => `${item.name} ×${item.quantity}`).join(", "); }
function productVisual(order) {
    const item = order.items[0];
    if (!item || !item.art || !item.packaging) return `<div class="order-product-placeholder" aria-hidden="true">✦</div>`;
    return `<div class="order-product-visual art-${item.art}" aria-hidden="true"><div class="product-pack pack-${item.packaging}"><span class="pack-brand">${item.brand}</span><span class="pack-label">${item.label}</span><span class="pack-size">${item.size}</span></div></div>`;
}
function render() {
    const counts = { unpaid: 0, toship: 0, transit: 0, completed: 0 };
    orders.forEach(order => { const group = categoryFor(order.status); if (group in counts) counts[group]++; });
    document.querySelectorAll(".order-tab").forEach(tab => { const group = tab.dataset.category; tab.classList.toggle("is-active", group === activeCategory); tab.querySelector("span").textContent = counts[group] ? counts[group] : ""; });
    const visible = orders.filter(order => categoryFor(order.status) === activeCategory);
    if (!visible.length) { ordersList.innerHTML = `<div class="orders-empty"><div>♡</div><h2>Belum ada pesanan di sini</h2><p>${activeCategory === "unpaid" ? "Pesanan yang menunggu pembayaran akan muncul di sini." : "Saat ada pembaruan pesanan, kamu bisa melihatnya di sini."}</p><a class="primary-button" href="index.html#products">Mulai belanja</a></div>`; return; }
    ordersList.innerHTML = visible.map(order => `<article class="order-card"><div class="order-card-top"><strong>${order.reference}</strong><span class="order-status status-${categoryFor(order.status)}">${labels[order.status] || order.status}</span></div><p class="order-date">Dibuat ${date(order.createdAt)}</p><div class="order-card-product">${productVisual(order)}<div><strong>${productSummary(order)}</strong><p>${order.items.reduce((sum, item) => sum + item.quantity, 0)} item · ${money(order.total)}</p>${order.trackingNumber ? `<small>${order.courier} · ${order.trackingNumber}</small>` : ""}</div></div><div class="order-card-actions"><button class="secondary-button" data-detail="${order.reference}">Lihat detail</button>${actions(order)}</div></article>`).join("");
}
function actions(order) {
    if (order.status === "PENDING_PAYMENT") return `<button class="primary-button" data-transition="PROCESSING" data-reference="${order.reference}">Lanjut bayar</button><button class="text-button danger-button" data-transition="CANCELLED" data-reference="${order.reference}">Batalkan</button>`;
    if (["SHIPPED", "IN_TRANSIT", "DELIVERED"].includes(order.status)) return `<button class="primary-button" data-transition="COMPLETED" data-reference="${order.reference}">Konfirmasi diterima</button>`;
    if (["COMPLETED", "DELIVERED"].includes(order.status)) return `<button class="secondary-button" data-buy-again="${order.reference}">Beli lagi</button>`;
    return "";
}
function detail(order) {
    const steps = [["Pesanan dibuat", order.createdAt], ["Pembayaran dikonfirmasi", order.paidAt], ["Dikirim", order.shippedAt], ["Selesai", order.completedAt]];
    document.getElementById("order-detail").innerHTML = `<p class="eyebrow">DETAIL PESANAN</p><h2 id="order-detail-title">${order.reference}</h2><span class="order-status status-${categoryFor(order.status)}">${labels[order.status] || order.status}</span><div class="detail-section"><h3>Produk</h3>${order.items.map(item => `<p>${item.name}<span>${item.quantity} × ${money(item.unitPrice)}</span></p>`).join("")}</div><div class="detail-section"><p>Subtotal <span>${money(order.subtotal)}</span></p><p>Ongkir <span>${money(order.shipping)}</span></p><p class="detail-total">Total pembayaran <span>${money(order.total)}</span></p></div><div class="detail-section"><h3>Pengiriman</h3><p>${order.customerName}<span>${order.customerPhone}</span></p><p>${order.address}, ${order.city} ${order.postalCode}</p>${order.courier ? `<p>${order.courier}<span>${order.trackingNumber || "Nomor resi belum tersedia"}</span></p>` : ""}</div><div class="detail-section"><h3>Perjalanan pesanan</h3><ol class="order-timeline">${steps.map(([name, value]) => `<li class="${value ? "done" : ""}"><strong>${name}</strong><span>${value ? date(value) : "Menunggu"}</span></li>`).join("")}</ol></div>`;
    orderDialog.showModal();
}
async function load() {
    try { const result = await api("/api/auth/me"); if (!result.user) { window.location.replace("login.html"); return; } document.getElementById("orders-greeting").textContent = `Halo ${result.user.name}, berikut pesananmu.`; const data = await api("/api/orders"); orders = data.orders; document.getElementById("orders-loading").hidden = true; document.getElementById("orders-content").hidden = false; render(); } catch (error) { document.getElementById("orders-loading").hidden = true; const box = document.getElementById("orders-error"); box.hidden = false; box.textContent = error.message; }
}
document.querySelector(".order-tabs").addEventListener("click", event => { const tab = event.target.closest("[data-category]"); if (tab) { activeCategory = tab.dataset.category; render(); } });
ordersList.addEventListener("click", async event => { const detailButton = event.target.closest("[data-detail]"); if (detailButton) return detail(orders.find(order => order.reference === detailButton.dataset.detail)); const transition = event.target.closest("[data-transition]"); if (transition) { transition.disabled = true; try { const result = await api(`/api/orders/${encodeURIComponent(transition.dataset.reference)}/status`, { method: "PATCH", body: JSON.stringify({ status: transition.dataset.transition }) }); orders = orders.map(order => order.reference === result.order.reference ? result.order : order); render(); } catch (error) { alert(error.message); transition.disabled = false; } return; } const buy = event.target.closest("[data-buy-again]"); if (buy) { const order = orders.find(item => item.reference === buy.dataset.buyAgain); localStorage.setItem("shoShopCartV1", JSON.stringify(order.items.map(item => ({ id: item.productId, quantity: item.quantity })))); window.location.href = "index.html"; } });
document.querySelector("[data-close-order-detail]").addEventListener("click", () => orderDialog.close());
document.getElementById("orders-logout").addEventListener("click", async () => { await api("/api/auth/logout", { method: "POST" }); window.location.href = "index.html"; });
load();
