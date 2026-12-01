const fs = require("node:fs");
const path = require("node:path");
const {
    createHash,
    randomBytes,
    scryptSync,
    timingSafeEqual
} = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const express = require("express");

const root = __dirname;
const databasePath = process.env.SHO_SHOP_DB || path.join(root, "data", "sho-shop.sqlite");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const sessionLifetimeSeconds = 60 * 60 * 24 * 30;
const freeShippingThreshold = 250000;
const standardShipping = 15000;

fs.mkdirSync(path.dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec("PRAGMA foreign_keys = ON");
database.exec(`
    CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        brand TEXT NOT NULL,
        name TEXT NOT NULL,
        label TEXT NOT NULL,
        size TEXT NOT NULL,
        category TEXT NOT NULL,
        price INTEGER NOT NULL CHECK (price >= 0),
        badge TEXT NOT NULL,
        art TEXT NOT NULL,
        packaging TEXT NOT NULL,
        description_id TEXT NOT NULL,
        description_en TEXT NOT NULL,
        highlights_id TEXT NOT NULL,
        highlights_en TEXT NOT NULL,
        stock INTEGER NOT NULL DEFAULT 25 CHECK (stock >= 0),
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
        id INTEGER PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        customer_name TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        address TEXT NOT NULL,
        city TEXT NOT NULL,
        postal_code TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
        shipping INTEGER NOT NULL CHECK (shipping >= 0),
        total INTEGER NOT NULL CHECK (total >= 0),
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS order_items (
        id INTEGER PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        product_id TEXT NOT NULL REFERENCES products(id),
        product_name TEXT NOT NULL,
        unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        UNIQUE (order_id, product_id)
    );

    CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS orders_user_id_created_at_idx ON orders(user_id, created_at);
`);

// Kept here (rather than in a destructive schema reset) so existing local stores
// receive the order-management fields when the server is next started.
function addColumnIfMissing(table, column, definition) {
    const columns = database.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some(item => item.name === column)) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

addColumnIfMissing("orders", "paid_at", "TEXT");
addColumnIfMissing("orders", "shipped_at", "TEXT");
addColumnIfMissing("orders", "completed_at", "TEXT");
addColumnIfMissing("orders", "courier", "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("orders", "tracking_number", "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing("orders", "estimated_delivery_at", "TEXT");
addColumnIfMissing("products", "stock", "INTEGER NOT NULL DEFAULT 25");
addColumnIfMissing("users", "role", "TEXT NOT NULL DEFAULT 'customer'");

const adminEmails = new Set((process.env.SHO_SHOP_ADMIN_EMAILS || "")
    .split(",").map(email => email.trim().toLowerCase()).filter(Boolean));
for (const email of adminEmails) {
    database.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(email);
}

function migrateLegacyOrderStatuses() {
    // In the original checkout flow, "received" meant that Sho Shop had
    // recorded the order; it did not mean delivery was received by the buyer.
    // Updating only that legacy value makes this safe to run at every startup.
    database.exec("BEGIN IMMEDIATE");
    try {
        database.prepare("UPDATE orders SET status = 'PROCESSING' WHERE status = 'received'").run();
        database.exec("COMMIT");
    } catch (error) {
        database.exec("ROLLBACK");
        throw error;
    }
}

migrateLegacyOrderStatuses();

const seedProducts = [
    {
        id: "dew-diary-cleanser",
        brand: "Dew Diary",
        name: "Mizu Dew Gentle Cleanser",
        label: "mizu dew",
        size: "120 ml",
        category: "Cleanser",
        price: 89000,
        badge: "DAILY FAVE",
        art: "cleanser",
        packaging: "cleanser",
        descriptionId: "Pembersih wajah lembut untuk menemani rutinitas pagi dan malam. Teksturnya nyaman digunakan sebagai langkah awal perawatan.",
        descriptionEn: "A gentle facial cleanser for your morning and evening routine, with a comfortable texture for the first step of your skincare ritual.",
        highlightsId: ["Membersihkan dengan lembut", "Nyaman untuk rutinitas harian", "Isi 120 ml"],
        highlightsEn: ["Gentle daily cleansing", "Comfortable for everyday use", "120 ml"]
    },
    {
        id: "bloom-lab-serum",
        brand: "Bloom Lab",
        name: "Petal Milk Barrier Serum",
        label: "petal milk",
        size: "30 ml",
        category: "Skincare",
        price: 149000,
        badge: "SHO PICK",
        art: "serum",
        packaging: "serum",
        descriptionId: "Serum bertekstur ringan yang membantu menjaga kelembapan dan membuat kulit terasa nyaman.",
        descriptionEn: "A lightweight serum that helps maintain hydration and keeps skin feeling comfortable.",
        highlightsId: ["Tekstur ringan", "Mudah menyatu dalam rutinitas", "Isi 30 ml"],
        highlightsEn: ["Lightweight texture", "Easy to add to your routine", "30 ml"]
    },
    {
        id: "cloud-nine-cream",
        brand: "Cloud Nine",
        name: "Cloud Soft Moisture Cream",
        label: "cloud soft",
        size: "50 g",
        category: "Skincare",
        price: 129000,
        badge: "SOFT TOUCH",
        art: "cream",
        packaging: "cream",
        descriptionId: "Krim pelembap dengan tekstur lembut untuk melengkapi rutinitas perawatan harian.",
        descriptionEn: "A moisturizer with a soft texture to round out your daily skincare routine.",
        highlightsId: ["Membantu menjaga kelembapan", "Tekstur lembut dan nyaman", "Isi 50 g"],
        highlightsEn: ["Helps maintain moisture", "Soft, comfortable texture", "50 g"]
    },
    {
        id: "sunny-side-uv",
        brand: "Sunny Side",
        name: "Daydream UV Essence SPF 50",
        label: "daydream uv",
        size: "50 ml",
        category: "Sunscreen",
        price: 119000,
        badge: "SUN CARE",
        art: "sunscreen",
        packaging: "sunscreen",
        descriptionId: "Essence sunscreen ringan untuk menjadi bagian dari rutinitas pagi sebelum beraktivitas.",
        descriptionEn: "A lightweight sunscreen essence for your morning routine before heading out.",
        highlightsId: ["SPF 50", "Tekstur essence ringan", "Isi 50 ml"],
        highlightsEn: ["SPF 50", "Lightweight essence texture", "50 ml"]
    },
    {
        id: "peachy-cheek-tint",
        brand: "Peachy Days",
        name: "Bloom Cheek & Lip Tint",
        label: "bloom tint",
        size: "4 g",
        category: "Makeup",
        price: 79000,
        badge: "NEW",
        art: "makeup",
        packaging: "makeup",
        descriptionId: "Tint mungil dengan warna lembut untuk memberi sentuhan segar pada bibir dan pipi.",
        descriptionEn: "A pocket-sized tint in a soft shade for a fresh touch on lips and cheeks.",
        highlightsId: ["Bisa digunakan di bibir dan pipi", "Mudah dibawa", "Isi 4 g"],
        highlightsEn: ["For lips and cheeks", "Easy to carry", "4 g"]
    },
    {
        id: "mori-dew-toner",
        brand: "Mori Dew",
        name: "Dewdrop Hydrating Toner",
        label: "dewdrop",
        size: "150 ml",
        category: "Skincare",
        price: 109000,
        badge: "HYDRATING",
        art: "toner",
        packaging: "toner",
        descriptionId: "Toner ringan untuk langkah persiapan kulit setelah membersihkan wajah.",
        descriptionEn: "A lightweight toner to prep your skin after cleansing.",
        highlightsId: ["Membantu memberi rasa lembap", "Ringan untuk dipakai sehari-hari", "Isi 150 ml"],
        highlightsEn: ["Helps skin feel hydrated", "Lightweight for everyday use", "150 ml"]
    },
    {
        id: "mellow-melt-balm",
        brand: "Mellow Melt",
        name: "Soft Melt Cleansing Balm",
        label: "soft melt",
        size: "80 g",
        category: "Cleanser",
        price: 135000,
        badge: "GENTLE CLEAN",
        art: "cream",
        packaging: "cream",
        descriptionId: "Balm pembersih dengan tekstur lembut untuk membantu mengangkat sisa makeup dan sunscreen.",
        descriptionEn: "A soft cleansing balm that helps remove makeup and sunscreen residue.",
        highlightsId: ["Tekstur balm yang meleleh", "Untuk langkah pembersihan pertama", "Isi 80 g"],
        highlightsEn: ["Melting balm texture", "For the first cleansing step", "80 g"]
    },
    {
        id: "peach-hour-glaze",
        brand: "Peach Hour",
        name: "Juicy Petal Lip Glaze",
        label: "juicy petal",
        size: "3.5 g",
        category: "Makeup",
        price: 99000,
        badge: "LOVELY COLOR",
        art: "makeup",
        packaging: "makeup",
        descriptionId: "Lip glaze dengan hasil akhir berkilau untuk melengkapi tampilan sehari-hari.",
        descriptionEn: "A glossy lip glaze to finish off your everyday look.",
        highlightsId: ["Hasil akhir berkilau", "Warna lembut untuk daily look", "Isi 3.5 g"],
        highlightsEn: ["Glossy finish", "A soft shade for everyday looks", "3.5 g"]
    }
];

const insertProduct = database.prepare(`
    INSERT OR IGNORE INTO products (
        id, brand, name, label, size, category, price, badge, art, packaging,
        description_id, description_en, highlights_id, highlights_en, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const seededAt = new Date().toISOString();
for (const product of seedProducts) {
    insertProduct.run(
        product.id,
        product.brand,
        product.name,
        product.label,
        product.size,
        product.category,
        product.price,
        product.badge,
        product.art,
        product.packaging,
        product.descriptionId,
        product.descriptionEn,
        JSON.stringify(product.highlightsId),
        JSON.stringify(product.highlightsEn),
        seededAt
    );
}

const app = express();
app.disable("x-powered-by");
app.use((request, response, next) => {
    response.set("X-Content-Type-Options", "nosniff");
    next();
});
app.use(express.json({ limit: "1mb" }));

function getSessionToken(request) {
    const cookieHeader = request.headers.cookie || "";
    const cookie = cookieHeader.split(";").map(value => value.trim()).find(value => value.startsWith("sho_session="));
    if (!cookie) {
        return "";
    }
    try {
        return decodeURIComponent(cookie.slice("sho_session=".length));
    } catch (error) {
        console.warn("Ignoring malformed session cookie.", error);
        return "";
    }
}

function getAuthenticatedUser(request) {
    const token = getSessionToken(request);
    if (!token) {
        return null;
    }

    const tokenHash = createHash("sha256").update(token).digest("hex");
    const session = database.prepare(`
        SELECT users.id, users.name, users.phone, users.email, users.role
        FROM sessions
        JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_hash = ? AND sessions.expires_at > ?
    `).get(tokenHash, new Date().toISOString());
    return session || null;
}

function requireAdminUser(request, response) {
    const user = requireAuthenticatedUser(request, response);
    if (!user) return null;
    if (user.role !== "admin") {
        response.status(403).json({ error: "Seller access is required." });
        return null;
    }
    return user;
}

function setSessionCookie(response, token, request) {
    response.cookie("sho_session", token, {
        httpOnly: true,
        sameSite: "lax",
        secure: request.secure,
        maxAge: sessionLifetimeSeconds * 1000,
        path: "/"
    });
}

function createSession(userId) {
    const token = randomBytes(32).toString("hex");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const createdAt = new Date();
    const expiresAt = new Date(createdAt.getTime() + sessionLifetimeSeconds * 1000).toISOString();
    database.prepare(`
        INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)
    `).run(tokenHash, userId, createdAt.toISOString(), expiresAt);
    return token;
}

function clearSession(request, response) {
    const token = getSessionToken(request);
    if (token) {
        const tokenHash = createHash("sha256").update(token).digest("hex");
        database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    }
    response.clearCookie("sho_session", {
        httpOnly: true,
        sameSite: "lax",
        secure: request.secure,
        path: "/"
    });
}

function requireAuthenticatedUser(request, response) {
    const user = getAuthenticatedUser(request);
    if (!user) {
        response.status(401).json({ error: "Please sign in to continue." });
        return null;
    }
    return user;
}

function normalizeText(value, maximumLength) {
    return typeof value === "string" ? value.trim().slice(0, maximumLength) : "";
}

function createUser(request, response) {
    const name = normalizeText(request.body.name, 100);
    const phone = normalizeText(request.body.phone, 40);
    const email = normalizeText(request.body.email, 254).toLowerCase();
    const password = typeof request.body.password === "string" ? request.body.password : "";

    if (name.length < 2 || phone.length < 7 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        response.status(400).json({ error: "Enter a valid name, phone number, and email address." });
        return;
    }
    if (password.length < 8 || password.length > 128) {
        response.status(400).json({ error: "Password must be between 8 and 128 characters." });
        return;
    }
    if (database.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
        response.status(409).json({ error: "An account with this email already exists." });
        return;
    }

    const salt = randomBytes(16).toString("hex");
    const passwordHash = scryptSync(password, salt, 64).toString("hex");
    const createdAt = new Date().toISOString();
    database.exec("BEGIN IMMEDIATE");
    try {
        const role = adminEmails.has(email) ? "admin" : "customer";
        const result = database.prepare(`
            INSERT INTO users (name, phone, email, password_salt, password_hash, role, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(name, phone, email, salt, passwordHash, role, createdAt);
        const userId = Number(result.lastInsertRowid);
        const token = createSession(userId);
        database.exec("COMMIT");
        setSessionCookie(response, token, request);
        response.status(201).json({ user: { id: userId, name, phone, email, role } });
    } catch (error) {
        database.exec("ROLLBACK");
        if (String(error.message).includes("users.email")) {
            response.status(409).json({ error: "An account with this email already exists." });
            return;
        }
        throw error;
    }
}

function loginUser(request, response) {
    const email = normalizeText(request.body.email, 254).toLowerCase();
    const password = typeof request.body.password === "string" ? request.body.password : "";
    const user = database.prepare(`
        SELECT id, name, phone, email, role, password_salt, password_hash
        FROM users WHERE email = ?
    `).get(email);

    if (!user || !password) {
        response.status(401).json({ error: "Email or password is incorrect." });
        return;
    }

    const passwordHash = scryptSync(password, user.password_salt, 64);
    const savedHash = Buffer.from(user.password_hash, "hex");
    if (passwordHash.length !== savedHash.length || !timingSafeEqual(passwordHash, savedHash)) {
        response.status(401).json({ error: "Email or password is incorrect." });
        return;
    }

    const token = createSession(user.id);
    setSessionCookie(response, token, request);
    response.json({ user: { id: user.id, name: user.name, phone: user.phone, email: user.email, role: user.role } });
}

function getProducts() {
    return database.prepare(`
        SELECT id, brand, name, label, size, category, price, badge, art, packaging, stock,
            description_id AS descriptionId, description_en AS descriptionEn,
            highlights_id AS highlightsId, highlights_en AS highlightsEn
        FROM products
        ORDER BY rowid
    `).all().map(product => ({
        ...product,
        highlightsId: JSON.parse(product.highlightsId),
        highlightsEn: JSON.parse(product.highlightsEn)
    }));
}

function validateOrderBody(body) {
    const customer = body.customer && typeof body.customer === "object" ? body.customer : {};
    const orderCustomer = {
        name: normalizeText(customer.name, 100),
        phone: normalizeText(customer.phone, 40),
        address: normalizeText(customer.address, 500),
        city: normalizeText(customer.city, 100),
        postalCode: normalizeText(customer.postalCode, 20)
    };
    const paymentMethods = ["cod", "bank_transfer", "qris"];

    if (
        orderCustomer.name.length < 2 ||
        orderCustomer.phone.length < 7 ||
        !orderCustomer.address ||
        !orderCustomer.city ||
        !orderCustomer.postalCode
    ) {
        const error = new Error("Complete the recipient and delivery details.");
        error.statusCode = 400;
        throw error;
    }
    if (!paymentMethods.includes(body.payment)) {
        const error = new Error("Choose a supported demo payment method.");
        error.statusCode = 400;
        throw error;
    }
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
        const error = new Error("Add between 1 and 30 products to your order.");
        error.statusCode = 400;
        throw error;
    }

    const quantities = new Map();
    for (const item of body.items) {
        if (
            !item ||
            typeof item.productId !== "string" ||
            !Number.isInteger(item.quantity) ||
            item.quantity < 1 ||
            item.quantity > 99
        ) {
            const error = new Error("Order items contain an invalid product or quantity.");
            error.statusCode = 400;
            throw error;
        }
        quantities.set(item.productId, (quantities.get(item.productId) || 0) + item.quantity);
    }

    return {
        customer: orderCustomer,
        payment: body.payment,
        note: normalizeText(body.note, 500),
        quantities
    };
}

function createOrder(request, response) {
    // Orders shown in My Orders are account-owned records.  Do not create an
    // unowned guest order here: it can never be retrieved by that screen.
    const user = requireAuthenticatedUser(request, response);
    if (!user) {
        return;
    }
    const validated = validateOrderBody(request.body);
    const reference = `SH-${Date.now().toString().slice(-8)}-${randomBytes(2).toString("hex").toUpperCase()}`;
    const createdAt = new Date().toISOString();
    database.exec("BEGIN IMMEDIATE");
    try {
        const items = [];
        let subtotal = 0;
        const getProduct = database.prepare("SELECT id, name, price, stock FROM products WHERE id = ?");
        const reserveStock = database.prepare("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?");
        for (const [productId, quantity] of validated.quantities) {
            const product = getProduct.get(productId);
            if (!product) {
                const error = new Error("One or more selected products are no longer available.");
                error.statusCode = 400;
                throw error;
            }
            if (Number(reserveStock.run(quantity, productId, quantity).changes) !== 1) {
                const error = new Error(`${product.name} does not have enough stock.`);
                error.statusCode = 409;
                throw error;
            }
            subtotal += product.price * quantity;
            items.push({ ...product, quantity });
        }
        const shipping = subtotal >= freeShippingThreshold ? 0 : standardShipping;
        const total = subtotal + shipping;
        const status = validated.payment === "cod" ? "PROCESSING" : "PENDING_PAYMENT";
        const result = database.prepare(`
            INSERT INTO orders (
                reference, user_id, customer_name, customer_phone, address, city,
                postal_code, payment_method, note, subtotal, shipping, total, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            reference,
            user.id,
            validated.customer.name,
            validated.customer.phone,
            validated.customer.address,
            validated.customer.city,
            validated.customer.postalCode,
            validated.payment,
            validated.note,
            subtotal,
            shipping,
            total,
            status,
            createdAt
        );

        const insertOrderItem = database.prepare(`
            INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
            VALUES (?, ?, ?, ?, ?)
        `);
        for (const item of items) {
            insertOrderItem.run(Number(result.lastInsertRowid), item.id, item.name, item.price, item.quantity);
        }
        database.exec("COMMIT");
        response.status(201).json({ order: { reference, status, subtotal, shipping, total, createdAt } });
    } catch (error) {
        database.exec("ROLLBACK");
        throw error;
    }
}

function getOrders(userId) {
    const orders = database.prepare(`
        SELECT id, reference, customer_name AS customerName, payment_method AS payment,
            subtotal, shipping, total, status, created_at AS createdAt,
            paid_at AS paidAt, shipped_at AS shippedAt, completed_at AS completedAt,
            courier, tracking_number AS trackingNumber,
            estimated_delivery_at AS estimatedDeliveryAt,
            address, city, postal_code AS postalCode, customer_phone AS customerPhone, note
        FROM orders
        ${userId === undefined ? "" : "WHERE user_id = ?"}
        ORDER BY created_at DESC
    `).all(...(userId === undefined ? [] : [userId]));
    const getItems = database.prepare(`
        SELECT order_items.product_id AS productId, order_items.product_name AS name,
            order_items.unit_price AS unitPrice, order_items.quantity,
            products.brand, products.label, products.size, products.art, products.packaging
        FROM order_items
        LEFT JOIN products ON products.id = order_items.product_id
        WHERE order_items.order_id = ?
    `);
    return orders.map(order => ({ ...order, items: getItems.all(order.id) }));
}

function getOrderHistory(userId) {
    return getOrders(userId);
}

const customerTransitions = {
    PENDING_PAYMENT: ["PROCESSING", "CANCELLED"],
    SHIPPED: ["COMPLETED"], IN_TRANSIT: ["COMPLETED"], DELIVERED: ["COMPLETED"]
};
const adminTransitions = {
    PENDING_PAYMENT: ["PROCESSING", "CANCELLED"], PAID: ["PROCESSING", "CANCELLED"],
    PROCESSING: ["SHIPPED", "CANCELLED"]
};

function transitionOrder(order, status, body) {
    const now = new Date().toISOString();
    const courier = status === "SHIPPED" ? normalizeText(body.courier, 80) || "Sho Shop Delivery" : "";
    const trackingNumber = status === "SHIPPED" ? normalizeText(body.trackingNumber, 100) : "";
    const estimatedDeliveryAt = status === "SHIPPED" ? normalizeText(body.estimatedDeliveryAt, 40) : "";
    database.exec("BEGIN IMMEDIATE");
    try {
        if (status === "CANCELLED") {
            const restore = database.prepare("UPDATE products SET stock = stock + ? WHERE id = ?");
            const items = database.prepare("SELECT product_id, quantity FROM order_items WHERE order_id = ?").all(order.id);
            for (const item of items) restore.run(item.quantity, item.product_id);
        }
        database.prepare(`UPDATE orders SET status = ?,
            paid_at = CASE WHEN ? = 'PROCESSING' AND paid_at IS NULL THEN ? ELSE paid_at END,
            shipped_at = CASE WHEN ? = 'SHIPPED' THEN ? ELSE shipped_at END,
            completed_at = CASE WHEN ? = 'COMPLETED' THEN ? ELSE completed_at END,
            courier = CASE WHEN ? = 'SHIPPED' THEN ? ELSE courier END,
            tracking_number = CASE WHEN ? = 'SHIPPED' THEN ? ELSE tracking_number END,
            estimated_delivery_at = CASE WHEN ? = 'SHIPPED' THEN ? ELSE estimated_delivery_at END
            WHERE id = ?`).run(status, status, now, status, now, status, now, status, courier,
            status, trackingNumber, status, estimatedDeliveryAt || null, order.id);
        database.exec("COMMIT");
    } catch (error) { database.exec("ROLLBACK"); throw error; }
}

function updateOrderStatus(request, response) {
    const user = requireAuthenticatedUser(request, response);
    if (!user) return;
    const status = normalizeText(request.body.status, 30).toUpperCase();
    const order = database.prepare("SELECT id, status FROM orders WHERE reference = ? AND user_id = ?")
        .get(request.params.reference, user.id);
    if (!order) {
        response.status(404).json({ error: "Order not found." });
        return;
    }
    if (!customerTransitions[order.status] || !customerTransitions[order.status].includes(status)) {
        response.status(409).json({ error: "This order status transition is not allowed." });
        return;
    }
    transitionOrder(order, status, request.body);
    response.json({ order: getOrderHistory(user.id).find(item => item.id === order.id) });
}

app.get("/api/products", (request, response) => {
    response.json({ products: getProducts() });
});

app.get("/api/auth/me", (request, response) => {
    response.json({ user: getAuthenticatedUser(request) });
});

app.post("/api/auth/register", createUser);

app.post("/api/auth/login", loginUser);

app.post("/api/auth/logout", (request, response) => {
    clearSession(request, response);
    response.status(204).end();
});

app.get("/api/orders", (request, response) => {
    const user = requireAuthenticatedUser(request, response);
    if (!user) {
        return;
    }
    response.json({ orders: getOrderHistory(user.id) });
});

app.patch("/api/orders/:reference/status", updateOrderStatus);

app.get("/api/admin/orders", (request, response) => {
    if (!requireAdminUser(request, response)) return;
    response.json({ orders: getOrders() });
});

app.get("/api/admin/summary", (request, response) => {
    if (!requireAdminUser(request, response)) return;
    const summary = database.prepare(`SELECT
        COUNT(*) AS totalOrders,
        SUM(CASE WHEN status = 'PENDING_PAYMENT' THEN 1 ELSE 0 END) AS pendingPayments,
        SUM(CASE WHEN status IN ('PAID', 'PROCESSING') THEN 1 ELSE 0 END) AS awaitingShipment,
        SUM(CASE WHEN status IN ('SHIPPED', 'IN_TRANSIT') THEN 1 ELSE 0 END) AS inTransit,
        SUM(CASE WHEN status IN ('COMPLETED', 'DELIVERED') THEN 1 ELSE 0 END) AS completed,
        COALESCE(SUM(CASE WHEN status NOT IN ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED') THEN total ELSE 0 END), 0) AS revenue
        FROM orders`).get();
    response.json({ summary });
});

app.patch("/api/admin/orders/:reference/status", (request, response) => {
    if (!requireAdminUser(request, response)) return;
    const status = normalizeText(request.body.status, 30).toUpperCase();
    const order = database.prepare("SELECT id, status FROM orders WHERE reference = ?").get(request.params.reference);
    if (!order) return response.status(404).json({ error: "Order not found." });
    if (!adminTransitions[order.status] || !adminTransitions[order.status].includes(status)) {
        return response.status(409).json({ error: "This seller status transition is not allowed." });
    }
    transitionOrder(order, status, request.body);
    response.json({ order: getOrders().find(item => item.id === order.id) });
});

app.post("/api/orders", createOrder);

app.use("/api", (request, response) => {
    response.status(404).json({ error: "API route not found." });
});

app.use("/data", (request, response) => {
    response.status(404).send("Not found.");
});

app.use(express.static(root, {
    dotfiles: "deny",
    index: "index.html",
    setHeaders(response) {
        response.set("Cache-Control", "no-cache");
    }
}));

app.use((request, response) => {
    response.status(404).send("Not found.");
});

app.use((error, request, response, next) => {
    if (response.headersSent) {
        next(error);
        return;
    }

    if (error.type === "entity.too.large") {
        response.status(413).json({ error: "Request body is too large." });
        return;
    }
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
        response.status(400).json({ error: "Request body must be valid JSON." });
        return;
    }

    console.error("Express request failed.", error);
    response.status(error.statusCode || 500).json({
        error: error.statusCode ? error.message : "The request could not be completed."
    });
});

const server = app.listen(port, host, () => {
    console.log(`Sho Shop running at http://${host}:${port}`);
    console.log(`SQLite database: ${databasePath}`);
});

function closeServer() {
    server.close(() => {
        database.close();
    });
}

process.on("SIGINT", closeServer);
process.on("SIGTERM", closeServer);
