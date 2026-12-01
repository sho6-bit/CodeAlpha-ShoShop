# Sho Shop

Sho Shop is a demo online storefront for skincare and makeup products. It features an Indonesian and English interface, a shopping bag, product details, user authentication, and a checkout flow that saves orders to a SQLite database.

## Features

- **Product catalog** — search, category filters, sorting, and product details.
- **Shopping bag** — add products and adjust quantities; bag contents are stored in the browser.
- **Checkout and stock** — account-owned checkout recalculates prices and totals server-side, reserves stock atomically, and rejects insufficient inventory.
- **User accounts** — register, sign in, sign out, and manage personal orders while signed in.
- **My Orders** — live unpaid, processing, delivery, and completed order views with protected status transitions and detail timelines.
- **Seller dashboard** — configured admins can search incoming orders, review totals, verify payment, and add shipment tracking.
- **Bilingual interface** — switch between Indonesian and English; the selected language is stored in the browser.
- **Data persistence** — products, users, sessions, orders, and order items are stored in SQLite.
- **Responsive layout** — storefront, sign-in, and registration pages support desktop and mobile screens.

## Technology

- HTML, CSS, and JavaScript
- Node.js and Express.js
- SQLite through the built-in `node:sqlite` module

## Requirements

- Node.js **22.13 or later**
- npm

## Run locally

From the project directory, run:

```bash
npm install
npm start
```

Then open [http://127.0.0.1:3000](http://127.0.0.1:3000).

On the first server start, the app creates `data/sho-shop.sqlite` and seeds the sample product catalog. No manual database setup is required.

## Server configuration

All configuration variables are optional:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Express HTTP port |
| `HOST` | `127.0.0.1` | Network address the server listens on |
| `SHO_SHOP_DB` | `data/sho-shop.sqlite` | SQLite database file location |
| `SHO_SHOP_ADMIN_EMAILS` | _(empty)_ | Comma-separated account emails granted seller/admin access |

Example: change the port in PowerShell:

```powershell
$env:PORT = "4000"
npm start
```

## API

All endpoints return JSON except the logout endpoint, which returns an empty response.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/products` | Retrieve the product catalog |
| `GET` | `/api/auth/me` | Check the current user session |
| `POST` | `/api/auth/register` | Create a new account |
| `POST` | `/api/auth/login` | Sign in to an account |
| `POST` | `/api/auth/logout` | End the current session |
| `GET` | `/api/orders` | Retrieve order history for the signed-in user |
| `POST` | `/api/orders` | Create an order for the signed-in account |
| `PATCH` | `/api/orders/:reference/status` | Move the signed-in user's order through a valid lifecycle transition |
| `GET` | `/api/admin/orders` | List all orders for an authorized seller |
| `GET` | `/api/admin/summary` | Seller dashboard counts and confirmed revenue |
| `PATCH` | `/api/admin/orders/:reference/status` | Seller payment, shipping, or cancellation transition |

Example request body for creating an order:

```json
{
  "customer": {
    "name": "Customer Name",
    "phone": "08123456789",
    "address": "Delivery address",
    "city": "Jakarta",
    "postalCode": "12345"
  },
  "payment": "cod",
  "items": [
    {
      "productId": "dew-diary-cleanser",
      "quantity": 1
    }
  ],
  "note": ""
}
```

Supported `payment` values: `cod`, `bank_transfer`, and `qris`.

## Order lifecycle

New bank-transfer and QRIS demo orders begin as `PENDING_PAYMENT`; COD orders begin as `PROCESSING`. The My Orders view maps `PENDING_PAYMENT` to **Belum Bayar**, `PAID`/`PROCESSING` to **Perlu Dikirim**, `SHIPPED`/`IN_TRANSIT` to **Sedang Diperjalanan**, and `COMPLETED`/`DELIVERED` to **Selesai**. Cancelled and refunded orders are excluded from these views.

Customers may only pay/cancel a pending order or confirm a delivered order. Sellers perform shipping transitions through seller-only endpoints; shipping updates may include `courier`, `trackingNumber`, and `estimatedDeliveryAt`. The server enforces ownership and role checks.

## Database and account security

The database automatically creates the `products`, `users`, `sessions`, `orders`, and `order_items` tables. Existing databases are migrated in place to add payment, shipping, completion, inventory, and user-role fields. Product prices and stock are read and reserved inside an SQLite transaction when an order is placed; cancellation restores reserved units. Demo shipping is Rp15,000 and is free for subtotals of Rp250,000 or more.

## Seller demo

Set `SHO_SHOP_ADMIN_EMAILS` before starting the server, then register or sign in with one of those emails. That account will see the **Seller** link and can open `admin.html`. For PowerShell:

```powershell
$env:SHO_SHOP_ADMIN_EMAILS = "seller@example.test"
npm start
```

Account passwords are stored as salted scrypt hashes. Sessions use an `HttpOnly` cookie. The local database file is stored in `data/` and is ignored by Git.

## Demo limitations

- The catalog contains sample products seeded on the first server start. Inventory is managed per product, but there is no product-management interface.
- Payment methods are simulations; no real payments are processed and no payment gateway is integrated.
- This project is intended for demonstration and local development. Additional configuration and security review are required before using it as a production service.
