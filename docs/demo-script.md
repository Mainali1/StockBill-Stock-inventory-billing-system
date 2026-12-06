# Demo script

A walkthrough of about ten minutes for the viva, in plain English. Each step ends with the requirement IDs
from [`SPEC.md`](SPEC.md) that it demonstrates.

## Before you start

Re-run the seed on the day of the demo. The sample sales are placed in the ten days up to today, so a fresh
seed makes "This week" and "This month" show real data.

```
npm run seed:demo
STOCKBILL_DB=./demo/stockbill-demo.db npm run dev
```

On Windows PowerShell set the variable first: `$env:STOCKBILL_DB = "./demo/stockbill-demo.db"`, then run `npm run dev`.

The demo shop is "Demo Mart" with 5 suppliers, 12 products, 6 supplier invoices and about 100 sales.
**Salt 1kg starts out of stock** (step 3 shows its OUT status and step 5 restocks it).

## The story to tell

One shop owner keeps stock under control: what the shop has, what it owes suppliers, and what it sold. The
app runs offline on one computer. Every number on screen is calculated from rows in one SQLite file.

## Walkthrough

1. **Sign in.** Enter a wrong password and show that the message is generic. Then sign in as `admin` with
   password `admin12345`. *Demonstrates AUTH-2, AUTH-4 and AUTH-5.*

2. **Dashboard overview, Low Inventory Alert & One-Click Restock.** Point to the cards for sales, profit, low-stock items and supplier dues. Change the
   date and watch the numbers and the week bars follow. Adjust the **Min threshold** input (or click `≤ 20`) in the **Low inventory alert** panel and click **Order restock** on an item to jump straight into **Suppliers** with a pre-filled **New invoice** ready to order the shortfall.
   *Demonstrates DASH-1 to DASH-7.*

3. **Inventory, Batch/Expiry & Barcode Labels.** Search for `tea`, toggle **Low stock only** or **Expiring / expired**, and inspect batch numbers and expiry status badges (`EXPIRED` / `EXPIRING SOON`). Edit a price below cost to show the warning, record a stock adjustment or CSV import, and click **Print labels** to preview the A4 SVG barcode sticker sheet. Delete **Soap Bar**, which has sales, and show that it is archived instead of removed.
   *Demonstrates INV-1 to INV-7.*

4. **Supplier balance and payment.** Open **Himal Traders**. Show its balance due, about Rs. 17,887, and its
   invoice history. Press **Record payment**, try an amount above the balance (it is refused), then press
   **Pay full balance** and confirm. A payment settles the oldest unpaid invoices first, in one transaction.
   *Demonstrates SUP-2, SUP-4 and SUP-5.*

5. **New supplier invoice that restocks Salt.** Still on Himal Traders, press **New invoice**, add **Salt 1kg**
   with quantity 40 and a unit cost, and save. Open Inventory and show that Salt 1kg now has 40 in stock.
   The invoice added stock and created an amount owed. *Demonstrates SUP-3 and INV-3.*

6. **Sales at a chosen date and time, Park/Split tender & PDF invoice printing.** Click **Shift / Z-Report** to open a cash shift with an opening float (`ZREP-1`). Add two items, click **Park bill** to hold the cart while checking another item, then click **Resume**. Select **Split** payment (`SAL-7`), split the tender across Cash, QR, and Credit, click **Print PDF invoice** (`SAL-6`) to preview the A4 invoice or 80mm receipt, and save. *Demonstrates SAL-1, SAL-2, SAL-3, SAL-6, SAL-7 and ZREP-1.*

7. **Try to oversell.** Add Tea 250g, which has 2 in stock, and try to raise its quantity to 5. The quantity
   stops at the stock level. The same rule is enforced again in the main process, which answers "Only 2 of Tea 250g in stock." if a request ever asks for more. *Demonstrates SAL-2.*

8. **Edit, delete, return & Credit Note.** Edit or delete a row in the day table (`SAL-4`), then click **Return** on a saved bill (`SAL-8`), return 1 unit, and inspect the generated **Credit Note** and restored inventory. Close the cash shift (`ZREP-1`) to inspect Cash/QR/Credit totals and drawer Over/Short variance on the printable Z-Report.
   *Demonstrates SAL-4, SAL-8 and ZREP-1.*

9. **Customer Khata & Printable Statement.** Open **Customers**, select a credit customer, inspect aging badges (`0-15d`, `16-30d`, `30+d`) on unpaid bills, and click **Print statement** to preview a date-range A4 ledger statement. *Demonstrates CUS-1.*

10. **Reports, Operating Expenses & Net Profit.** Open **Reports**, switch to the **Expenses** tab to add a rent or utility expense, and return to **Profit** to show Gross Profit minus Operating Expenses yielding true Net Profit (`EXP-1`). Export CSV and test **Print report**. *Demonstrates DASH-1, DASH-4, REP-1 to REP-7 and EXP-1.*

11. **Settings: Backup Restore, Audit Log, Updates & Desk Clerk RBAC.** Open **Settings**, configure an automated SQLite backup, inspect verified snapshots and **Restore** (`BKP-8`), review the immutable **Staff Activity Audit Log** (`AUD-1`), check GitHub Releases for updates (`UPD-6`), and sign in as a **Desk Clerk** (`cashier`) to demonstrate RBAC scoping. *Demonstrates BKP-7, BKP-8, AUD-1, UPD-6, RBAC-1 to RBAC-7 and AUTH-3.*

## Questions to expect

| Question | Short answer |
|---|---|
| Why is money stored as whole numbers? | Paisa as integers avoid the rounding errors that decimals cause. Conversion to rupees happens only on screen. |
| How is SQL injection prevented? | Only prepared statements with bound parameters. Search text goes through `escapeLike`. AUTH-5 tests real payloads. |
| How are passwords stored? | As bcrypt hashes with cost 10. No handler ever returns a hash. |
| Why can the screens not read the database? | They are sandboxed. They can only call named IPC channels, and the main process validates every input and checks user role permissions. |
| Where is "do not sell more than the stock" enforced? | In the main process, inside the sale transaction. The screen only helps the owner. |
| How does automated backup protect the SQLite database? | It uses `better-sqlite3`'s online backup API (`db.backup`) to write consistent timestamped copies on a daily/on-close schedule and prunes older files automatically. |
| How do you know every requirement is tested? | `docs/requirements-trace.md` lists each ID with its test files. `tests/docs.test.ts` fails if one has none. |
| What if the documents drift from the code? | The same test compares `schema.sql` and the ER diagram with the migrated database. |
| Why archive instead of delete? | A product or supplier with history must stay, or old sales and invoices would point to nothing. |

## If something goes wrong

- **The data looks wrong or empty.** Close the app and run `npm run seed:demo` again. It recreates the demo file.
- **The app asks you to sign in again.** The session lives in memory and ends when the app closes.
- **A native module error on start.** Run `npm run rebuild:electron` once, then `npm run dev`.
