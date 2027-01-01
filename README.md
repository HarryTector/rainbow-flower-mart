# 🌸 Rainbow Flower Mart — Wholesale Flower Accounting App

An **offline-first, multi-phone mobile web app (PWA)** built for **Rainbow Flower Mart** in **English** with **INR (₹)** and **kg** units.

## Features
- **Works Offline:** Add Sales, Purchases, Payments, and Expenses without internet.
- **Multi-Phone Sync:** Tap **Sync** when connected to the internet so all 3–4 phones see the exact same data.
- **WhatsApp Sharing:** Export any **Bill** or **Buyer/Supplier Ledger** as **PDF** or **Excel (.xlsx)** and share directly on WhatsApp.
- **Installable on Phones:** Open in Chrome (Android) or Safari (iPhone) and tap **Add to Home Screen**.

---

## How to Host on GitHub (Free)
1. Create a new repository on [GitHub](https://github.com) named `rainbow-flower-mart`.
2. Upload all files from `d:\Rainbow` to the repository.
3. Go to **Settings → Pages → Branch: `main` → Save**.
4. Your app will be live at `https://your-username.github.io/rainbow-flower-mart/`.

## How to Enable Multi-Phone Sync (Free via Supabase)
1. Create a free account at [Supabase](https://supabase.com) and create a new project.
2. Open **SQL Editor** in Supabase, paste the contents of `supabase-schema.sql`, and click **Run**.
3. Go to **Project Settings → API** and copy your **Project URL** and **anon public key**.
4. On each of your 3–4 phones, open the app → **More** tab → **Multi-Phone Cloud Sync Setup**, paste the URL and Key, and tap **Save Sync Settings**.
