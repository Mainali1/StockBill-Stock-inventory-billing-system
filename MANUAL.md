# StockBill User Manual

**A simple, step-by-step guide for shop owners and counter staff.**

StockBill is a desktop billing, inventory, and accounts manager for retail and wholesale shops. Everything works directly on your computer—even without an internet connection—and if your shop has more than one computer, your counter computers can sync live with your main shop computer over your shop's Wi-Fi or local network.

---

## Table of Contents

1. [Who Can Use StockBill? (Owner vs. Desk Clerk)](#1-who-can-use-stockbill-owner-vs-desk-clerk)
2. [Getting Started: First-Time Setup & Signing In](#2-getting-started-first-time-setup--signing-in)
3. [Using the Top Menu & Screen Modes](#3-using-the-top-menu--screen-modes)
4. [Dashboard (Your Daily Shop Snapshot)](#4-dashboard-your-daily-shop-snapshot)
5. [Sales (Counter Billing, Barcodes, Receipts & Shifts)](#5-sales-counter-billing-barcodes-receipts--shifts)
6. [Inventory (Products, Stock Levels, Stocktake & Barcode Stickers)](#6-inventory-products-stock-levels-stocktake--barcode-stickers)
7. [Customers (Khata / Credit Accounts & Statements)](#7-customers-khata--credit-accounts--statements)
8. [Suppliers (Purchase Orders, Invoices, FIFO Payments & Ledger)](#8-suppliers-purchase-orders-invoices-fifo-payments--ledger)
9. [Reports & Shop Expenses](#9-reports--shop-expenses)
10. [Settings (Shop Details, Staff, Sync, Backups & Updates)](#10-settings-shop-details-staff-sync-backups--updates)
11. [Using Multiple Computers in One Shop (Shop Sync)](#11-using-multiple-computers-in-one-shop-shop-sync)
12. [Common Questions & Troubleshooting](#12-common-questions--troubleshooting)

---

## 1. Who Can Use StockBill? (Owner vs. Desk Clerk)

StockBill has two types of user accounts so you can protect private shop profits and settings while letting counter staff bill customers quickly.

| Screen / Feature | Owner | Desk Clerk (Cashier) |
| :--- | :--- | :--- |
| **Dashboard** | Full view (Sales, Profit, Stock Alerts, Supplier Invoices) | Daily sales total & bill count only |
| **Sales (POS)** | Full billing, receipts, returns, cash shifts, and **Void bill** | Full billing, receipts, returns, and cash shifts |
| **Inventory** | View, search, add/edit products, adjust stock, stocktake, CSV import/export, print barcode stickers | View stock & selling prices, export CSV, and print barcode stickers (buying cost is hidden) |
| **Customers (Khata)** | View customers, add/edit, receive credit payments, print statements | View customers, add/edit, receive credit payments, print statements |
| **Suppliers** | Full access (invoices, purchase orders, payments, ledger) | *Hidden* |
| **Reports** | Sales, Profit, Stock, Supplier Dues, and Expenses | Sales and Stock only (cost & profit are hidden) |
| **Settings** | Shop info, tax/currency, QR code, staff accounts, backups, sync, updates, activity log | *Hidden* |

---

## 2. Getting Started: First-Time Setup & Signing In

### A. Setting Up Your Main Shop Computer (First Time Only)

The very first time you open StockBill, you will see the **First-time setup** screen:

1. **Choose your language** at the top right (**English** or **नेपाली**). You can switch languages anytime later in Settings.
2. Fill in your shop's basic details:
   - **Shop name**: Your store name (this appears at the top of receipts and invoices).
   - **Username**: Create the main Owner username (for example, `owner` or your first name).
   - **Password** and **Confirm password**: Choose a password at least 6 characters long.
3. Click **Create shop & account**. StockBill will log you in automatically and take you to the **Dashboard**.

> **Setting up a second counter computer instead?**  
> On the Setup screen, click **Connect as Desk Clerk Terminal** instead of creating a new shop. See [Section 11](#11-using-multiple-computers-in-one-shop-shop-sync) for the exact steps.

### B. Signing In Every Day

1. Open StockBill.
2. Select your language at the top if needed (**English** or **नेपाली**).
3. Type your **Username** and **Password**.
4. Press **Enter** or click **Sign in**.

> **Security Lock:** If someone types the wrong password **5 times in a row**, StockBill locks login for **30 seconds** with a countdown timer before allowing another try.

---

## 3. Using the Top Menu & Screen Modes

Across the top of every screen is the navigation bar:

- **StockBill / Navigation Links**: Click **Dashboard**, **Sales**, **Inventory**, **Customers**, **Suppliers**, **Reports**, or **Settings** to move between screens.
- **Stock Alert Badge (next to Inventory)**: If any item is out of stock, low on stock, or close to its reorder level, a small colored number appears next to **Inventory**. Click **Inventory** to see those items right away.
- **Sync Status Badge** (shown when Shop Sync is turned on): Shows whether your computer is **Hosting**, **Connected**, **Syncing**, or **Offline**, along with a **Sync** button to refresh immediately. If a counter computer saved bills while offline, an amber counter badge shows how many bills are waiting to sync.
- **Screen Mode Buttons (`Windowed` | `Bordered` | `Borderless`)**:
  - **Windowed**: Normal movable desktop window.
  - **Bordered**: Full screen while keeping the Windows/Mac title bar visible.
  - **Borderless**: True full-screen counter mode with no window borders.
  - **Shortcut**: Press **F11** on your keyboard anytime to switch quickly between **Borderless** and normal window view.
- **Your Name & Role + `Sign out`**: Shows who is currently logged in (for example, `Rijan · Owner`). Always click **Sign out** when stepping away from the counter or switching cashiers.

---

## 4. Dashboard (Your Daily Shop Snapshot)

The **Dashboard** gives you a quick overview of how the shop is doing on any day.

### Buttons & Controls on Dashboard
- **Date Picker & `Today` button** (top right): Pick any past date to look back at that day's numbers, or click **Today** to jump back to today.
- **`New sale` button** (top right): Opens the **Sales** billing screen immediately.
- **Summary Cards**:
  - **Sales on [Date]** (shown to everyone) and **Bills / Units sold**.
  - **Profit** and **Due to suppliers** (shown to the **Owner** only).
- **Customer Credit (Khata) Banner** *(when customers owe money)*: Shows the total credit money waiting to be collected. Click **Open Khata** to go straight to Customers.
- **Sales This Week Chart**: A bar chart showing Sunday–Saturday sales for the selected week (and profit bars for Owners).
- **Needs Restock / Low Inventory Monitor** *(Owner view)*:
  - Type a number or click **`<= 5`**, **`<= 10`**, **`<= 20`**, or **`<= 50`** to filter items running low.
  - Click **Order restock** to create supplier Purchase Orders automatically, or click **Restock** next to any item to open it in Inventory.
- **Recent Supplier Invoices** *(Owner view)*: Shows the latest bills received from suppliers and whether they are **PAID**, **PARTIAL**, or **DUE**.

---

## 5. Sales (Counter Billing, Barcodes, Receipts & Shifts)

The **Sales** screen is split into two sides: **finding/scanning items** on the left, and **building the bill** on the right. Below them sits the list of today's bills and hourly sales chart.

### Keyboard Shortcuts (Hotkeys) at the Counter
You can bill without touching the mouse using these keys:

| Key | Action |
| :--- | :--- |
| **F2** | Jump straight to the **Barcode scanner** box |
| **F4** | **Park bill** (put current customer's cart on hold) |
| **F8** | Switch payment method to **Cash** |
| **F9** | Switch payment method to **QR** |
| **F12** | **Save sales** (finish and record the bill) |

---

### Step-by-Step: Making a Sale

1. **Add items to the bill** (use any of these methods):
   - **USB Barcode Scanner**: Simply scan the barcode! Even if your cursor isn't inside the barcode box, StockBill detects rapid scanner input automatically. Or press **F2**, scan/type the barcode, and click **Add**.
   - **Search Box**: Type a product name or code in **Search products by name or code...**, or click a **Category** chip, then click **Add** next to the item. If you press **Enter** and only one matching item (or exact barcode) is found, it adds automatically.
2. **Adjust Quantity or Price (if needed)**:
   - Use **`-`** and **`+`** buttons or type a quantity directly. Items measured in weights/liquids (`kg`, `g`, `L`, `ml`, etc.) allow decimal quantities like `0.5` or `1.25`.
   - You can edit the unit price box on a line if giving a special rate. If the price is lower than the buying cost, StockBill shows a red warning and asks for confirmation before saving.
   - Click **`×`** on the right of a row to remove that item.
3. **Check Date & Time (`When`)**:
   - By default, it uses the current date and time. To enter an older missed bill, change the date/time box, or click **Now** to reset to the current time.
4. **Select Customer**:
   - Leave on **Walk-in** for regular cash/QR customers.
   - Pick a saved customer from the dropdown if they are buying on credit (**Khata**) or if you want their name printed on the invoice.
5. **Choose Payment Method**:
   - **Cash**: Paid in cash. An optional **Cash tendered** box appears—type the note amount the customer gave you (or click **Exact**), and StockBill instantly calculates **Change due** (or **Short**) so you never miscount change.
   - **QR**: Paid via phone QR/UPI/wallet. If you uploaded your shop QR image in Settings, StockBill displays it right on the screen and on the printed bill.
   - **Credit**: Puts the full bill onto the selected customer's Khata balance. *(You must choose a Customer first.)*
   - **Split**: Customer pays using a mix of Cash, QR, and/or Credit. Type how much they paid in each box, or click **Rem** next to any box to fill in the remaining balance automatically. All three must add up to the bill total.
6. **Discount & Tax**:
   - Type a flat discount amount in **Discount** if applicable.
   - Tick **Add VAT / GST** if tax should be added to this bill.
7. **Complete the Sale**:
   - Click **Save sales** (or press **F12**).
   - *(Optional)* Click **Print PDF invoice** *before* saving if a customer asks for an unpaid estimate/proforma preview first.

---

### Putting a Customer on Hold (`Park bill`)
If a customer forgets their wallet or needs to grab one more item while another customer is waiting:
1. Click **Park bill** (or press **F4**). The cart clears immediately so you can serve the next person.
2. All held carts appear in a **Parked bills** box above the cart.
3. Click **Resume** to bring a held bill back (save or park your current cart first), or **Discard** to delete it.

---

### Printing Receipts, A4 Invoices & Saving PDFs
- After saving a bill, click **Last invoice (`BILL-XXXX`)** at the top right, or click **PDF** / **Print** / **Receipt** next to any bill in the **Bills & Receipts** section below.
- Inside the receipt window, switch between two formats at the top:
  - **PDF Invoice (A4)**: Full-page formal invoice with shop header, Tax/PAN/VAT ID, customer details, itemized table, payment QR code, and signature lines.
  - **Thermal Receipt (80mm)**: Narrow receipt strip designed for POS thermal printers.
- Click **Save PDF** to save a `.pdf` file directly to your computer, or **Print / Save PDF** / **Print receipt** to send it to your printer.

---

### Returns & Credit Notes (`Return`)
When a customer brings back sold items:
1. Scroll down to **Bills & Receipts** for that date and click **Return** on the bill.
2. Enter the **Return qty** for each returned item. StockBill automatically calculates the **Total refund** (including proportional discount/tax).
3. Choose **Refund method**:
   - **Cash** (reduces the open Cash Shift expected cash)
   - **QR**
   - **Credit Note (reduce customer Khata)** *(available if the bill belongs to a saved customer)*
4. Optionally type a **Reason**, then click **Confirm return**.
5. Stock is added back to inventory automatically, and a printable **Credit Note** pops up.

---

### Canceling a Mistake (`Void bill` — Owner Only)
Completed bills cannot be silently erased or edited in place, keeping your stock and cash totals honest. If an entire bill was entered by mistake:
1. *(Owner only)* Click **Void** on the bill in the **Bills & Receipts** list or **Void bill** in the day's table.
2. Type a clear **Reason** (at least 3 characters, e.g., *"Wrong customer selected"*).
3. Click **Confirm void**.
   - Stock is put back into inventory, customer credit balance is reversed, cash shift totals update, and the bill stays visible with a **VOIDED** stamp for your audit trail.

---

### Cash Drawer Shift & Z-Report (`Shift / Z-Report`)
Track how much cash should be inside the cash drawer at the start and end of a day or cashier shift:
1. Click **Shift / Z-Report** at the top right of the **Sales** screen.
2. **Start of shift**: Enter your starting drawer float (**Opening cash float**) and click **Open shift**.
3. **During the shift**: StockBill automatically adds Cash sales and subtracts Cash refunds, alongside QR and Credit totals.
4. **End of shift**: Count the physical cash in your drawer, enter it under **Counted drawer cash**, add any **Closing notes**, and click **Close shift & reconcile**.
   - StockBill calculates any **Over** or **Short** variance automatically.
   - Click **Save PDF** or **Print Z-Report** to keep a signed end-of-day sheet, or view past shifts under **Recent shifts**.

---

## 6. Inventory (Products, Stock Levels, Stocktake & Barcode Stickers)

Go to **Inventory** to check stock, add new items, update prices, adjust damaged goods, or print barcode labels.

### Understanding the Filters & Alert Colors
- At the top, cards show total **SKUs**, **Units in stock**, **Stock value (cost)** *(Owner only)*, **Retail value**, **Low / Out**, **Nearing reorder**, and **Expiring <=30d**.
- Click any filter chip under the search box to narrow the list:
  - **All**, or any **Category** name
  - **All alerts**, **Out of stock**, **Low only**, **Nearing reorder**, or **Expiring <=30d**
  - Owners can also filter by a specific **Supplier** dropdown.
- Status stamps on rows:
  - **IN STOCK**: Healthy quantity above reorder level.
  - **NEAR REORDER**: Getting close to your reorder threshold (highlighted amber).
  - **LOW** / **OUT**: At or below reorder level, or zero remaining (highlighted red).
  - **EXPIRING SOON** / **EXPIRED**: Shown when a product's expiry date is within 30 days or past due.

### Adding or Editing a Product (Owner Only)
1. Click **Add product** (top right) or click **Edit** on any existing product row.
2. Fill in the product details on the right panel:
   - **Product name**: Clear name (e.g., `Basmati Rice 20kg`).
   - **Product code / Barcode**: Scan or type the package barcode, or click **Auto** to generate a clean code automatically.
   - **Category** & **Unit**: Type or choose a category and unit (`pcs`, `kg`, `g`, `L`, `ml`, `box`, `pack`, `dozen`, `bag`, `bottle`). Units like `kg`, `g`, `L`, and `ml` allow decimal quantities.
   - **Primary supplier** *(and optional Additional suppliers)*: Pick who supplies this product, or click **+ New** to create a supplier without leaving Inventory.
   - **Cost** (what you pay) and **Selling price** (what customers pay). StockBill shows your live **Profit per unit**, **Margin %**, and **Markup %**, and warns you if Selling price is below Cost.
   - **Quantity** and **Reorder level** (when StockBill should warn you to buy more).
   - **Batch no.** and **Expiry date** *(optional, useful for groceries, cosmetics, or medicines)*.
3. Click **Save changes**.

> **Viewing History:** When editing an existing product, scroll to the bottom of the right panel to see **Recent stock adjustments** and the full **Movement ledger** (every purchase, sale, return, and adjustment for that item).

### Recording Damaged, Expired, or Miscounted Items (`Adjust stock` — Owner Only)
1. Click a product to open it, then click **Adjust stock**.
2. Pick a **Reason**: *Damaged*, *Expired*, *Customer return*, or *Physical count correction*.
3. Enter **Quantity change** (use a minus sign to subtract, like `-2`, or a positive number to add, like `5`) and an optional note.
4. Click **Apply adjustment**.

### Counting Shelves in Bulk (`Stocktake` — Owner Only)
Use **Stocktake** when doing a weekly or monthly physical shelf count:
1. Click **Stocktake** at the top right of Inventory.
2. Scan a product's barcode or search its name in the filter box—StockBill jumps straight to that row's count box.
3. Type the actual number you counted on the shelf. Rows where the count differs from the system show the exact **+ / -** difference live.
4. Add an optional note (e.g., *"Monthly shelf check"*) and click **Apply stocktake**. Only the items that changed will be adjusted and logged.

### Printing Barcode & Price Stickers (`Print labels`)
1. Click **Print labels** at the top right of Inventory. *(Tip: If you select a product first, it starts with 4 labels queued for that item.)*
2. Set how many sticker copies (`0` to `40`) you want for each product. Even items without a barcode get a valid scannable code automatically (`SB-00001`, etc.).
3. Preview the A4 label sheet, then click **Save PDF** or **Print labels sheet** to print onto A4 sticker paper.

### Bulk Import & Export (`Import CSV` / `Export CSV`)
- **Export CSV**: Downloads your current filtered inventory list as a spreadsheet `.csv` file (hides buying cost if a Desk Clerk exports).
- **Import CSV** *(Owner only)*: Click **Import CSV**, select a **Default supplier**, and either choose a `.csv` file or paste rows. Click **Fill sample** inside the window to see the exact column layout (`name,code,category,cost,price,quantity,reorder_level,unit`). Existing items with matching codes/names update; new ones are created.

---

## 7. Customers (Khata / Credit Accounts & Statements)

Use **Customers** to manage regular buyers who take goods on credit (**Khata**).

### Adding & Managing Customers
- Click **Add customer** (top right) to enter a customer's **Name**, **Phone**, **Address**, and **Notes**, then click **Save customer**.
- Click any customer on the left table to view their details on the right:
  - Total **Balance due** and **DUE** / **PAID** stamp.
  - **Credit bills** list, showing **Aging** badges (`0-15d`, `Overdue 16-30d`, `Overdue 30+d`) for unpaid credit bills.
  - **Payment history** list.

### Receiving a Khata Payment
1. Click the customer who came to pay.
2. Click **Receive payment**.
3. Type the amount they are paying, or click **Pay full balance** to fill the entire balance automatically.
4. Add an optional note (e.g., *"Cash received"* or *"QR ref 4821"*) and click **Save payment**.

### Printing a Customer Account Statement
1. Click the customer, then click **Print statement**.
2. Choose **From** and **To** dates at the top. StockBill shows Opening Balance, every bill, credit note, payment, and the final Closing Balance.
3. Click **Save PDF** to save it, or **Print / Save PDF** to print it out for the customer.

---

## 8. Suppliers (Purchase Orders, Invoices, FIFO Payments & Ledger)

*(Available to Owners only.)* The **Suppliers** screen tracks who you buy stock from, what items each supplier provides, purchase orders, supplier bills, and what you owe them.

### Step 1: Add Suppliers & Assign Products
- Click **Add supplier** (top right), enter their **Name**, **Contact person**, **Phone**, **Address**, **What they supply**, and **Notes**, then click **Save supplier**.
- Click a supplier on the left to open their profile on the right.
- Click **Assign items** to tick which inventory products this supplier sells to you (and choose primary vs. additional suppliers).

### Step 2: Reordering Low Stock & Purchase Orders (POs)
StockBill makes restocking fast:
- **1-Click Low Stock Reorder**: Click **Reorder low stock** at the top right. StockBill automatically groups all Low/Out items by their supplier and suggests how many units to order. Edit quantities if needed, then click **Save as draft** or **Create & mark ordered** for each supplier.
- **Manual Purchase Order**: Select a supplier and click **New purchase order**, pick products, quantities, and expected cost, then click **Create purchase order**.
- Inside **Purchase orders** on a supplier's panel, you can:
  - Click **Mark ordered** on a Draft PO.
  - Click **Print PO** (or **Save PDF**) to send the order sheet to your supplier.
  - Click **Receive as invoice** once the delivery truck arrives—enter the supplier's **Invoice no.**, **Invoice date**, and any **Paid now** amount, and click **Confirm & add stock** to convert the PO into an invoice and raise inventory stock automatically.
  - Click **Cancel PO** if an order is canceled.

### Step 3: Entering a Supplier Purchase Invoice Directly
If stock arrives without a Purchase Order:
1. Select the supplier and click **New invoice**.
2. Enter the supplier's **Invoice number**, **Date**, and **Notes**.
3. Pick each **Product**, **Quantity received**, **Unit cost**, and optional **Batch no.** / **Expiry date**.
   - Need to add a brand-new item while entering the bill? Click **+ Create new product** right inside the invoice form.
   - Click **+ Add item** to add more rows.
4. If you paid cash/transfer on delivery, type that amount in **Paid now** (the rest stays as balance due to the supplier).
5. Click **Save invoice**. Stock quantities and product costs update automatically.

### Step 4: Paying a Supplier (`Record payment` — FIFO)
When you pay money toward your supplier balance:
1. Click the supplier and click **Record payment**.
2. Enter the **Amount** (or click **Pay full balance**) and click **Confirm payment**.
3. StockBill automatically pays off the supplier's **oldest unpaid invoices first** (FIFO — First-In, First-Out) and updates each invoice between **DUE**, **PARTIAL**, and **PAID**.

### Step 5: Viewing Supplier Ledger & Account Statement (`Ledger & Statement`)
To double-check every bill, how payments were split across invoices, and print a formal party ledger:
1. Select a supplier and click **Ledger & Statement**.
2. Inside the window you will see:
   - **Summary strip**: Opening Balance, Period Purchases, Period Payments, and **Closing Balance**.
   - **FIFO Payment Allocation Breakdown**: Shows exactly how each payment settled specific invoices (`INV-101`, `INV-102`, etc.) and any partial balance still open.
   - **Running Ledger Table**: Every purchase invoice and payment in chronological order with running balance.
3. Adjust the **From** / **To** dates at the top if needed, then click **Save PDF** or **Print / Save PDF** to share or file the statement.

---

## 9. Reports & Shop Expenses

Open **Reports** from the top menu.

### Report Tabs
- **Sales**: Total sales, number of bills, daily sales bar chart (plus hourly breakdown when viewing a single day). *(Available to Owner & Desk Clerk.)*
- **Profit** *(Owner only)*: Total Sales, Cost of Goods Sold, **Gross Profit**, **Operating Expenses**, **Net Profit**, Sales vs. Profit comparison chart, **Top Selling Products**, and Expense Breakdown.
- **Stock**: Total Stock Value *(Owner only)*, number of products, and the **Low & Out of Stock** table. *(Available to Owner & Desk Clerk.)*
- **Supplier dues** *(Owner only)*: Total owed across all suppliers and each supplier's remaining due balance.
- **Expenses** *(Owner only)*: Record daily shop overhead costs (like *Rent*, *Electricity / Water*, *Staff Wages*, *Transport / Delivery*, *Packaging / Supplies*, *Maintenance*, or *Other*) so your **Profit** report shows true **Net Profit**. Fill the **Record an expense** form and click **Save expense**, or click **Delete** to remove an entry.

### Date Ranges, Printing & CSV Export
- On Sales and Profit reports, click **Today**, **This week**, **This month**, or **Custom** (to pick **From** and **To** dates).
- Click **Export CSV** (top right) to open the report data in Excel/spreadsheets, or **Print report** to print or save as PDF.

---

## 10. Settings (Shop Details, Staff, Sync, Backups & Updates)

*(Owner only.)* Scroll through **Settings** to configure everything about your shop:

### 1. Language
Switch the entire app between **English** and **नेपाली (Nepali)** at any time.

### 2. Multi-User Shop Sync
Configure whether this computer works alone (**Standalone PC**), acts as the **Host Shop Server**, or connects as a **Desk Clerk Terminal**. *(See [Section 11](#11-using-multiple-computers-in-one-shop-shop-sync) for step-by-step instructions.)*

### 3. Shop Profile, Currency, Tax & Payment QR
- **Shop Name, Address, Phone, Tax ID**: Appears on every printed receipt, A4 invoice, and statement.
- **Quick Regional Presets** (1-click setup):
  - **India GST (`₹` · `en-IN`)**: Sets `₹`, `1,25,000.00` grouping, `GST` (`18%`), and `GSTIN`.
  - **Nepal VAT (`Rs.` · `en-IN`)**: Sets `Rs.`, `1,25,000.00` grouping, `VAT` (`13%`), and `PAN / VAT No.`.
  - **Global (`$` · `en-US`)**: Sets `$`, `125,000.00` grouping, `Tax` (`10%`), and `Tax ID`.
- You can also customize **Currency symbol**, **Number grouping**, **Tax label**, **Tax ID label**, **Default tax rate (%)**, and **Receipt footer** manually.
- **Payment QR Code**: Enter a **QR label / UPI or merchant name** (e.g., *Shop QR Pay*) and click **Upload QR image** (`PNG`, `JPG`, or `WEBP`). Once saved, your QR appears on the Sales counter screen and prints onto customer invoices and thermal receipts.
- Click **Save settings** at the bottom of the box when done.

### 4. Staff & Roles
- View all users and whether they are **ACTIVE** or **DISABLED**.
- Under **Add staff account**, enter a **Username**, **Password** (6+ characters), choose **Desk Clerk** or **Owner**, and click **Create account**.
- Click **Reset password** next to any staff member to set a new password, or **Disable** / **Enable** to pause or restore someone's login without deleting their billing history. *(Note: You cannot disable your own active Owner account.)*

### 5. Manual Backup & Reset
- **Download JSON backup**: Saves a full copy of your shop data to a `.json` file that you can copy onto a USB pendrive or cloud folder.
- **Restore from JSON file**: Replaces current data from a previously saved `.json` backup file.
- **Reset demo data**: Clears current transactions and restores sample demo items *(use only when testing/demonstrating, never on a live shop!)*.

### 6. Automated Database Backups & Restore
StockBill can automatically back up your complete shop database safely:
1. Tick **Enable automated backups**.
2. Keep the default folder or click **Browse folder** to pick a safe destination (such as a OneDrive/Google Drive synced folder or secondary drive).
3. Choose **Backup schedule**: *Daily + on app close*, *Once per day*, or *When closing app*.
4. Set **Keep last N copies** (for example, `14`).
5. Click **Save backup schedule** (or **Back up now** for an immediate verified snapshot).
6. **To restore an automatic backup**: Find the backup in **Stored backup copies** and click **Restore**. StockBill automatically saves an emergency copy of your current data before restoring, just in case.

### 7. Screen Window Mode
Pick **Windowed**, **Bordered full screen**, or **Borderless full screen** (also toggled anytime with **F11**).

### 8. Application Updates (No Admin Password Needed)
When a new version of StockBill is released:
1. You will see an update banner at the top bar, or you can open **Settings -> Application updates** and click **Check for updates**.
2. If an update is found, click **Download vX.X.X**.
3. Once finished, click **Restart & install vX.X.X**.
4. StockBill installs into your normal Windows user folder, so updates finish cleanly **without asking for Administrator approval** and **never touch your shop database**.

### 9. Activity & Audit Log
See a complete timestamped history of who did what—sales, returns, voided bills, stock changes, supplier payments, staff updates, and backups. Filter by category (e.g., *Sales*, *Inventory*, *Suppliers*) or type a staff **Username** and click **Refresh log**.

---

## 11. Using Multiple Computers in One Shop (Shop Sync)

If you have a main office/counter PC (**Host**) and one or more extra counter PCs (**Desk Clerk Terminals**) connected to the same shop Wi-Fi or LAN cable, all computers stay synchronized automatically. When a cashier sells an item at Counter 2, stock updates immediately on the Owner's PC and at Counter 1.

### Step 1: Turn On Host Mode on the Main Computer
1. Sign in as **Owner** on your main shop computer.
2. Go to **Settings -> Multi-user shop sync**.
3. Click **Host Shop Server** (keep port `38450` unless instructed otherwise).
4. Give this PC a **This computer's name** (for example, `Main Counter`).
5. Click **Save sync settings**.
6. Note down two things shown inside the panel (use the **Copy** buttons if helpful):
   - The **Host network address** (looks like `http://192.168.1.25:38450`)
   - The **Shop pairing key**

*(Keep the main Host computer turned on with StockBill open while counter terminals are billing.)*

### Step 2: Connect Each Counter Computer (Desk Clerk Terminal)
**Option A — Brand-new counter computer (Setup screen):**
1. Open StockBill and click **Connect as Desk Clerk Terminal**.
2. Enter the **Main Shop Address (`http://...`)**, **Shop Pairing Key**, and a **Terminal Name** (like `Counter 2`).
3. Click **Test Connection**, then **Connect & Finish Setup**.
4. Sign in with any **Owner** or **Desk Clerk** username created on the Host computer.

**Option B — Existing counter computer (Login screen or Settings):**
- From the **Login** screen, click **Terminal Sync Connection**, choose **Connect to Main Shop PC (Desk Clerk Terminal)**, enter the Host address and Pairing Key, click **Test**, and click **Save Connection**.
- Or from **Settings -> Multi-user shop sync** (as Owner), choose **Desk Clerk Terminal**, fill in the address and key, click **Test connection**, and click **Save sync settings**.

### What Happens If Wi-Fi Drops While Billing? (Offline Queue)
If the Wi-Fi briefly disconnects at a counter terminal while ringing up a Walk-in **Cash** or **QR** bill:
- StockBill safely saves the bill into an **Offline Queue** banner at the top of the **Sales** screen instead of losing it.
- As soon as the network reconnects, StockBill **automatically sends** the queued bills to the main shop computer (or you can click **Sync queued bills now**).
- *(Note: Credit/Khata bills require live connection to the Host computer so customer balances stay accurate.)*

---

## 12. Common Questions & Troubleshooting

- **I forgot a staff member's password.**  
  Sign in as an **Owner**, go to **Settings -> Staff & roles**, click **Reset password** next to that staff member, type a new password (6+ characters), and click **Save password**.

- **I got locked out on the Login screen.**  
  Wait **30 seconds** for the countdown to finish after 5 wrong password attempts, double-check Caps Lock, and try again.

- **My barcode scanner types the numbers, or isn't adding the item.**  
  Make sure your USB scanner is set to press **Enter** after scanning (most scanners do this out of the box), and check that the product's **Product code / Barcode** in Inventory matches the label. You can always press **F2** to focus the scanner box.

- **Why is there no Delete button on a saved sale bill?**  
  To protect your cash drawer totals, Khata balances, and stock numbers from silent mistakes, saved bills are permanent. Use **Return** when items are brought back, or ask an **Owner** to click **Void** with a reason if the whole bill was a mistake.

- **A Desk Clerk says they can't see profit, cost price, Suppliers, or Settings.**  
  That is intentional! StockBill hides buying costs, profit figures, suppliers, and shop settings from **Desk Clerk** accounts. Sign in with an **Owner** account to access those screens.

- **How do I save a PDF instead of printing on paper?**  
  On any invoice, receipt, Z-report, label sheet, customer statement, or supplier statement window, click the **Save PDF** button to choose a folder and save a `.pdf` file directly.

- **Updating on Windows from a very old version asks for Administrator permission once.**  
  Older versions installed inside `Program Files` required Windows Admin permission one last time to remove the old folder. Every new version after that installs inside your normal user folder and updates automatically without Admin prompts.
