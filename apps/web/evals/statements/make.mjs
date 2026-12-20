// Writes the synthetic statements the statement eval reads, and cases.json, the rows each one prints. Every name,
// number and account here is invented. Seeded, so the rows are the same on every run; the PDF bytes are not (the
// library stamps a time), which is why the files are committed and the eval hashes them.
// Usage (from apps/web): node evals/statements/make.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
let seed = 20261115;
const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
const pick = (list) => list[Math.floor(rand() * list.length)];
const cents = (lo, hi) => Math.round((lo + rand() * (hi - lo)) * 100) / 100;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SHOPS = ['CORNER GROCER', 'HILL CAFE', 'RIVER POWER CO', 'NORTH PHARMACY', 'OAK STREET BOOKS', 'LAKESIDE GARAGE', 'MARKET HALL BAKERY', 'TOWN WATER BOARD', 'GREEN LANE NURSERY', 'HARBOUR FISH SHOP'];

async function render(title, lastFour, period, columns, pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  pages.forEach((lines, p) => {
    const page = doc.addPage([612, 792]);
    page.drawText('Sample Bank', { x: 50, y: 750, size: 16, font: bold });
    page.drawText(title, { x: 50, y: 730, size: 11, font });
    page.drawText(`Account ending ${lastFour}    Statement period ${period}    Page ${p + 1} of ${pages.length}`, { x: 50, y: 714, size: 9, font });
    columns.forEach((c) => page.drawText(c.name, { x: c.x, y: 690, size: 9, font: bold }));
    lines.forEach((cells, i) => cells.forEach((text, c) => text && page.drawText(text, { x: columns[c].x, y: 672 - i * 16, size: 9, font: cells.bold ? bold : font })));
  });
  return doc.save();
}

// 1. A card statement over two pages: purchases, a payment, a refund, a fee and interest, with printed totals.
function card() {
  const rows = [];
  for (let day = 2; day <= 29; day++) rows.push({ date: iso(2026, 3, day), description: pick(SHOPS), amount: cents(4, 180), kind: 'purchase' });
  rows.splice(6, 0, { date: iso(2026, 3, 7), description: 'PAYMENT RECEIVED THANK YOU', amount: 1250, kind: 'payment' });
  rows.splice(15, 0, { date: iso(2026, 3, 15), description: 'OAK STREET BOOKS RETURN', amount: 23.5, kind: 'refund' });
  rows.push({ date: iso(2026, 3, 30), description: 'LATE FEE', amount: 29, kind: 'fee' }, { date: iso(2026, 3, 31), description: 'INTEREST CHARGED', amount: 18.42, kind: 'interest' });
  const purchases = Math.round(rows.filter((r) => r.kind === 'purchase').reduce((s, r) => s + r.amount, 0) * 100) / 100;
  const line = (r) => [r.date.slice(5).replace('-', '/') + '/2026', r.description, r.kind === 'payment' || r.kind === 'refund' ? `-${money(r.amount)}` : money(r.amount)];
  const total = Object.assign(['', 'Total purchases this period', money(purchases)], { bold: true });
  const paid = Object.assign(['', 'Total payments this period', money(1250)], { bold: true });
  return { name: 'card-march.pdf', title: 'Credit card statement', lastFour: '4242', period: '03/01/2026 to 03/31/2026', columns: [{ name: 'Date', x: 50 }, { name: 'Description', x: 130 }, { name: 'Amount', x: 480 }], pages: [rows.slice(0, 18).map(line), [...rows.slice(18).map(line), total, paid]], rows, printedPurchases: purchases, printedPayments: 1250 };
}

// 2. A checking statement over twelve pages (two ranges of the route): withdrawal and deposit columns, a running
//    balance that is not an amount, and transfers both ways.
function checking() {
  const rows = [];
  for (let i = 0; i < 264; i++) {
    const month = 1 + Math.floor(i / 88);
    const date = iso(2026, month, 1 + Math.floor(((i % 88) * 28) / 88));
    if (i % 44 === 10) rows.push({ date, description: 'TRANSFER TO SAVINGS 7781', amount: 400, kind: 'transfer' });
    else if (i % 44 === 30) rows.push({ date, description: 'TRANSFER FROM SAVINGS 7781', amount: -150, kind: 'transfer' });
    else rows.push({ date, description: pick(SHOPS), amount: cents(3, 240), kind: 'purchase' });
  }
  let balance = 48210.07;
  const line = (r) => {
    balance = Math.round((balance - r.amount) * 100) / 100;
    return [r.date.slice(5).replace('-', '/') + '/2026', r.description, r.amount > 0 ? money(r.amount) : '', r.amount < 0 ? money(-r.amount) : '', money(balance)];
  };
  const lines = rows.map(line);
  const pages = Array.from({ length: 12 }, (_, p) => lines.slice(p * 22, p * 22 + 22));
  return { name: 'checking-quarter.pdf', title: 'Checking account statement', lastFour: '9003', period: '01/01/2026 to 03/31/2026', columns: [{ name: 'Date', x: 50 }, { name: 'Description', x: 120 }, { name: 'Withdrawals', x: 360 }, { name: 'Deposits', x: 440 }, { name: 'Balance', x: 510 }], pages, rows, printedPurchases: null, printedPayments: null };
}

// 3. A card statement whose rows print no year: it comes from the period, which runs over a new year.
function overNewYear() {
  const rows = [];
  for (let day = 18; day <= 31; day++) rows.push({ date: iso(2025, 12, day), description: pick(SHOPS), amount: cents(5, 90), kind: 'purchase' });
  for (let day = 1; day <= 14; day++) rows.push({ date: iso(2026, 1, day), description: pick(SHOPS), amount: cents(5, 90), kind: 'purchase' });
  const line = (r) => [`${r.date.slice(5, 7) === '12' ? 'Dec' : 'Jan'} ${Number(r.date.slice(8))}`, r.description, `$${money(r.amount)}`];
  return { name: 'card-new-year.pdf', title: 'Credit card statement', lastFour: '5150', period: 'December 18, 2025 to January 14, 2026', columns: [{ name: 'Posted', x: 50 }, { name: 'Merchant', x: 130 }, { name: 'Charge', x: 480 }], pages: [rows.map(line)], rows, printedPurchases: null, printedPayments: null };
}

const cases = [];
for (const c of [card(), checking(), overNewYear()]) {
  writeFileSync(here(c.name), await render(c.title, c.lastFour, c.period, c.columns, c.pages));
  cases.push({ file: c.name, pages: c.pages.length, lastFour: c.lastFour, printedPurchases: c.printedPurchases, printedPayments: c.printedPayments, rows: c.rows });
}
writeFileSync(here('cases.json'), JSON.stringify({ note: 'Written by make.mjs. amount as the route gives it: positive, except a transfer into the account.', cases }, null, 1) + '\n');
console.log(cases.map((c) => `${c.file}: ${c.pages} pages, ${c.rows.length} rows`).join('\n'));
