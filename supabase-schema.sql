-- Run this SQL once in your Supabase SQL Editor to enable multi-phone sync

create table if not exists parties (
  id text primary key,
  name text not null,
  type text not null, -- 'buyer' or 'supplier'
  phone text,
  updated_at timestamptz default now()
);

create table if not exists entries (
  id text primary key,
  type text not null, -- 'sale', 'purchase', 'payment_in', 'payment_out', 'expense'
  date text not null,
  party_id text,
  party_name text,
  flower_name text,
  weight_kg numeric default 0,
  rate_per_kg numeric default 0,
  amount numeric not null,
  payment_mode text default 'cash', -- 'cash', 'upi', 'credit'
  notes text,
  created_by text,
  updated_at timestamptz default now()
);

-- Allow all team phones with the anon key to read/write
alter table parties enable row level security;
alter table entries enable row level security;

create policy "Allow all parties" on parties for all using (true) with check (true);
create policy "Allow all entries" on entries for all using (true) with check (true);
