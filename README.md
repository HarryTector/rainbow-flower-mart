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

## How to Enable Multi-Phone Sync (Free via Google Drive)
1. Go to [Google Cloud Console](https://console.cloud.google.com/), create a project, and enable the **Google Drive API**.
2. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application) and add your Vercel/Netlify URL under **Authorized JavaScript origins**.
3. On each of your 3–4 phones, open the app → **More** tab → **Google Drive Sync**, paste your **Google OAuth Client ID**, and tap **Save Sync Settings**.
4. Tap **Sync** in the top-right corner and sign in with the **same Gmail account** on all 4 phones.
