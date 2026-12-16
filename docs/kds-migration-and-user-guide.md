# Panduan Migration KDS & Manajemen Akun Kitchen (`spark-kaspin`)

Dokumen ini menjelaskan cara menerapkan migration Kitchen Display System (KDS) ke Core `spark-kaspin` dan mengelola akun dapur melalui **Supabase Dashboard**. Gunakan project Staging yang memiliki baseline POS setara untuk uji coba terlebih dahulu.

Untuk KDS yang memakai username dan password Spark, ikuti [akses KDS melalui API Spark](#akses-kds-melalui-api-spark). Bagian bernomor di bawah membahas integrasi langsung melalui Supabase Auth.

[Buka file migration `20261215000000_kds_realtime_status.sql`](../supabase/migrations/20261215000000_kds_realtime_status.sql).

---

## Akses KDS melalui API Spark

Role `kitchen` memakai akun Spark di `app_users` dan session cookie yang dikeluarkan oleh `/api/auth/login`. Untuk jalur ini, jalankan [migration akses dashboard KDS](../supabase/migrations/20261216000000_kds_dashboard_access.sql) pada database POS yang digunakan server Spark, lalu deploy perubahan API. Migration tersebut juga memasang kolom status dan tabel riwayat bila diperlukan.

Admin Spark membuat akun dengan `POST /api/users`. Ambil UUID cabang dari database target dengan `SELECT id, name FROM public.stores WHERE active ORDER BY name;`. Daftar kosong memberi akun nol cabang. Untuk mengganti daftar, kirim `storeIds` bersama `username`, `role`, dan `active` ke `PATCH /api/users/{id}`. Jika `storeIds` dihilangkan saat mengedit akun kitchen, daftar sebelumnya tetap digunakan.

```json
{
  "username": "sarkopkitchen",
  "password": "<PASSWORD_YANG_DIPILIH_ADMIN>",
  "role": "kitchen",
  "storeIds": ["<UUID_CABANG_1>", "<UUID_CABANG_2>"],
  "active": true
}
```

Klien memanggil `POST /api/auth/login` dengan JSON `username` dan `password`. Setelah login, kirim session cookie Spark pada permintaan berikutnya. Gunakan origin yang sama dengan API Spark atau proxy di backend aplikasi KDS. Klien dapat mengambil ulang daftar pesanan melalui API untuk memperbarui layar.

| Metode dan endpoint | Parameter | Respons |
| --- | --- | --- |
| `GET /api/kds/stores` | Session kitchen | `{ stores }` berisi cabang aktif yang diberikan kepada akun, zona waktu, dan tanggal bisnis per cabang |
| `GET /api/kds/orders` | `store_id`, opsional `business_date`, `limit`, `offset` | `{ store_id, business_date, orders }` dengan nomor struk, waktu transaksi, item, status, dan `done_at` |
| `GET /api/kds/items/status` | `store_id`, `transaction_code`, `line_number`, opsional `limit`, `offset` | `{ events }` dengan riwayat status item terbaru terlebih dahulu |
| `PATCH /api/kds/items/status` | JSON `store_id`, `transaction_code`, `line_number`, `expected_status`, `status` | Status item dan `done_at` setelah perubahan |
| `POST /api/auth/logout` | Session kitchen | Menghapus session cookie |

`business_date` memakai format `YYYY-MM-DD` dan secara default mengikuti tanggal di zona waktu cabang. `limit` default 50 dan maksimum 100. `offset` default 0. `receipt_number` berupa string agar angka struk panjang tetap utuh. Status yang diterima adalah `ongoing`, `pending`, `preparing`, `cooking`, `ready`, `done`, dan `cancelled`.

Contoh body untuk `PATCH /api/kds/items/status`.

```json
{
  "store_id": "<UUID_CABANG>",
  "transaction_code": "<KODE_TRANSAKSI>",
  "line_number": 0,
  "expected_status": "preparing",
  "status": "done"
}
```

Kirim status yang terakhir dibaca sebagai `expected_status`. Jika item sudah berubah ke status lain, API mengembalikan `409` agar klien membaca ulang pesanan. Mengirim ulang perubahan ke status yang sudah tersimpan menghasilkan respons yang sama tanpa menambah riwayat. Perubahan ke `done` mengisi `done_at`. Perubahan berikutnya ke status lain mengosongkannya.

API mengembalikan `401` jika sesi tidak valid, `403` untuk role atau cabang di luar cakupan, dan `404` jika item yang akan diubah tidak ditemukan. Untuk mencabut akses, nonaktifkan akun atau keluarkan cabang dari `storeIds`.

---

## 1. Ringkasan Perubahan Database

Migration berjalan dalam satu transaksi (`BEGIN … COMMIT`) dan dapat dijalankan ulang pada schema yang kompatibel. Perbedaan grant, policy, atau struktur yang tidak kompatibel perlu ditinjau sebelum rollout.

### A. Perubahan pada Tabel Inti (`public.pos_transaction_items`)
- Menambahkan 2 kolom:
  - `status text NOT NULL DEFAULT 'pending'`
  - `done_at timestamptz`
- Menambahkan constraint `pos_transaction_items_status_check` untuk 7 status KDS:
  `ongoing`, `pending`, `preparing`, `cooking`, `ready`, `done`, `cancelled`.
- Menambahkan index `pos_transaction_items_store_status_idx (store_id, status)`.
- Item yang sudah ada dan item baru mendapat `status = 'pending'` saat kolom dibuat atau saat baris baru disisipkan. Worker POS mengirim sembilan kolom item saat `upsert` dan mengabaikan kolom KDS, sehingga sync ulang mempertahankan `status` dan `done_at`. Uji ulang dengan worker asli di Staging. [Normalisasi item](../lib/pos/normalize.ts), [upsert POS](../lib/sync.ts).

### B. Tabel & Fungsi Baru Milik KDS
1. **`public.pos_item_status_events`**
   - Riwayat yang ditulis oleh aplikasi KDS (`id`, `store_id`, `transaction_code`, `line_number`, `from_status`, `to_status`, `changed_at`). Aplikasi menulis riwayat secara terpisah dari perubahan status. Verifikasi kedua operasi di Staging.
   - Primary key `(id, store_id, transaction_code, line_number)` dengan FK `ON DELETE CASCADE` ke `stores` dan `pos_transaction_items`.
2. **`public.kds_authorized_users`**
   - Daftar allowlist akun Supabase Auth (`user_id`, `store_id`, `store_ids`, `label`, `active`, `created_at`, `updated_at`).
   - `store_ids` berisi UUID cabang yang diizinkan. Isi `store_id` dengan `NULL` saat menggunakan daftar ini.
   - `store_id = <uuid>` memberi akses ke satu cabang aktif jika `store_ids` bernilai `NULL`.
   - Jika kedua kolom bernilai `NULL`, akun mendapat akses ke semua cabang aktif.
3. **`public.kds_can_access_store(target_store_id uuid)`**
   - Fungsi helper `SECURITY DEFINER` agar RLS dapat memverifikasi `auth.uid()` tanpa membuka `SELECT` tabel `kds_authorized_users` ke klien.

### C. Keamanan, RLS & Supabase Realtime
- Migration memeriksa RLS yang sudah aktif pada tabel inti, grant tulis POS yang sudah ada, dan policy tambahan yang berlaku untuk `authenticated`. Jika ada konflik, transaksi dibatalkan agar grant dan policy tersebut dapat ditinjau terlebih dahulu.
- Akun `authenticated` yang aktif di allowlist dapat membaca `stores`, `pos_transactions`, `pos_transaction_items`, dan `pos_item_status_events` sesuai cabang aktif yang diizinkan. Akun dapat mengubah `status` dan `done_at` serta menambah riwayat. Admin atau `service_role` mengelola tabel `kds_authorized_users`.
- Migration menambahkan `pos_transactions`, `pos_transaction_items`, dan `pos_item_status_events` ke publication `supabase_realtime`. RLS memfilter event `INSERT` dan `UPDATE`. Supabase Realtime dapat mengirim primary key baris yang dihapus ke luar cakupan cabang. Migration menonaktifkan event `DELETE` saat publication kosong atau khusus KDS. Jika publication bersama masih mengirim `DELETE`, migration berhenti agar konfigurasi tersebut dapat ditinjau. [Dokumentasi Realtime Supabase](https://supabase.com/docs/guides/realtime/postgres-changes#receive-old-records).

---

## 2. Langkah Eksekusi / Merge ke Database Core

### Langkah 1 — Periksa Project Tujuan

1. Cocokkan nama dan project ref di **Supabase Dashboard**. Jalankan langkah berikut di Staging sebelum menjadwalkan Core. Pilih waktu POS sepi karena perubahan schema dan index mengambil lock pada tabel POS.
2. Di **SQL Editor → New query**, jalankan pemeriksaan berikut. Pastikan `supabase_realtime` muncul dan `pubinsert` serta `pubupdate` bernilai `true`. Jika `pubdelete` bernilai `true`, pastikan daftar tabel publication kosong atau hanya berisi tabel KDS.

```sql
SELECT p.pubname, p.pubinsert, p.pubupdate, p.pubdelete,
       ARRAY(SELECT schemaname || '.' || tablename
             FROM pg_publication_tables WHERE pubname = p.pubname
             ORDER BY schemaname, tablename) AS published_tables
FROM pg_publication p
WHERE p.pubname = 'supabase_realtime';
```

### Langkah 2 — Jalankan Migration di SQL Editor
1. Buka **SQL Editor → New query** di project tujuan.
2. Salin seluruh isi [file migration](../supabase/migrations/20261215000000_kds_realtime_status.sql) dan klik **Run**. Jika query gagal, tinjau pesan error sebelum mencoba kembali.
3. Setelah berhasil, catat project ref, nama file, dan tanggal eksekusi. SQL Editor menerapkan SQL secara langsung, sehingga entri histori Supabase CLI perlu direkonsiliasi jika kelak deployment beralih ke CLI. [Dokumentasi migration Supabase](https://supabase.com/docs/guides/deployment/database-migrations).

### Langkah 3 — Verifikasi Hasil Migration
Jalankan query verifikasi berikut di tab SQL Editor baru. Pastikan `status` bertipe `text` dengan `NOT NULL` dan default `pending`. Pastikan `done_at` bertipe `timestamp with time zone`, enam policy `kds_*` terpasang pada empat tabel, dan tiga tabel terdaftar dalam publication dengan `pubdelete = false`.

```sql
-- 1. Pastikan kolom status & done_at sudah ada di pos_transaction_items
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'pos_transaction_items'
  AND column_name IN ('status', 'done_at')
ORDER BY ordinal_position;

-- 2. Pastikan seluruh policy kds_* aktif untuk role authenticated
SELECT tablename, policyname, roles, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('stores', 'pos_transactions', 'pos_transaction_items', 'pos_item_status_events')
ORDER BY tablename, policyname;

-- 3. Pastikan tabel sudah masuk publication supabase_realtime
SELECT t.tablename, p.pubdelete
FROM pg_publication_tables t
JOIN pg_publication p ON p.pubname = t.pubname
WHERE t.pubname = 'supabase_realtime'
  AND t.schemaname = 'public'
  AND t.tablename IN ('pos_transactions', 'pos_transaction_items', 'pos_item_status_events')
ORDER BY t.tablename;
```

### Langkah 4 — Arahkan Aplikasi KDS ke Core
1. Buat akun kitchen di project tujuan dan beri akses cabang sesuai bagian **3.1**.
2. Di konfigurasi aplikasi KDS, gunakan `SUPABASE_URL` dan publishable key dari project yang sama. Nama `SUPABASE_PUBLISH_KEY` mengikuti konfigurasi aplikasi KDS yang digunakan.
3. Di Staging, login dengan akun kitchen dan ubah status item. Pastikan status dan riwayat tersimpan, layar kedua menerima update Realtime, dan sync POS berikutnya mempertahankan status. Coba juga dengan akun tanpa akses dan akun yang hanya diberi akses ke cabang lain. Jika POS dapat menyisipkan atau mengurutkan ulang item pada struk, uji kondisi itu karena worker memakai posisi item sebagai `line_number`.
4. Verifikasi pengaturan aplikasi KDS sebelum mengarahkannya ke Core.
   - Pengurutan toko default memakai `is_default DESC, name ASC` dan format jam berdasarkan `store.time_zone` (WITA `Asia/Makassar` / WIB `Asia/Jakarta`).
   - Deduplikasi event Realtime `UPDATE` dengan payload identik (karena worker `spark-kaspin` melakukan `upsert` berkala pada transaksi hari berjalan).

---

## 3. Panduan Manajemen Akun KDS di Supabase

Seluruh pengelolaan akun dilakukan langsung melalui **Supabase Dashboard → Authentication** dan **SQL Editor** (atau **Table Editor**).

### 3.1 Tambah Akun Kitchen Baru
1. Buat akun di **Authentication → Users → Add user → Create new user**. Centang **Auto Confirm User** jika akun perlu langsung login.
2. Salin UUID akun dari **Authentication → Users**. Untuk akses satu cabang, salin UUID cabang yang benar dari hasil `SELECT id, name FROM public.stores WHERE active ORDER BY name;`.
3. Pilih cakupan akses yang sesuai dan ganti placeholder UUID pada contoh SQL. Periksa hasil `RETURNING`, lalu konfirmasi cakupan akun di bagian **3.2**.

Jika project sudah memiliki allowlist KDS, tinjau cakupan akun yang ada melalui bagian **3.2**.

**Opsi A — Akses satu cabang**

```sql
INSERT INTO public.kds_authorized_users (user_id, store_id, label, active)
SELECT u.id, s.id, 'Kitchen', true
FROM auth.users u
JOIN public.stores s ON s.id = '<STORE_UUID>'::uuid AND s.active
WHERE u.id = '<AUTH_USER_UUID>'::uuid
ON CONFLICT (user_id) DO NOTHING
RETURNING user_id, store_id, active;
```

**Opsi B — Akses semua cabang aktif (`store_id` dan `store_ids` bernilai `NULL`)**

```sql
INSERT INTO public.kds_authorized_users (user_id, store_id, label, active)
SELECT u.id, NULL, 'Kitchen', true
FROM auth.users u
WHERE u.id = '<AUTH_USER_UUID>'::uuid
ON CONFLICT (user_id) DO NOTHING
RETURNING user_id, store_id, active;
```

**Akses `sarkopkitchen@gmail.com` ke dua cabang di Core**

Setelah migration KDS terbaru terpasang, jalankan [SQL akses dua cabang](../supabase/maintenance/grant-kds-kitchen-two-stores.sql) di project Core. SQL memeriksa akun Supabase Auth dan kedua UUID cabang aktif, kemudian menampilkan dua cabang yang diberikan kepada akun tersebut.

### 3.2 Lihat Daftar Seluruh Akun KDS & Hak Cabangnya
```sql
SELECT
  k.user_id,
  u.email,
  k.label,
  CASE
    WHEN k.store_ids IS NOT NULL THEN COALESCE(
      (SELECT string_agg(branch.name, ', ' ORDER BY branch.name)
       FROM public.stores branch WHERE branch.id = ANY(k.store_ids)),
      'CABANG TIDAK DITEMUKAN'
    )
    ELSE COALESCE(s.name, 'SEMUA CABANG')
  END AS akses_cabang,
  k.store_ids,
  k.active,
  k.updated_at
FROM public.kds_authorized_users k
LEFT JOIN auth.users u ON u.id = k.user_id
LEFT JOIN public.stores s ON s.id = k.store_id
ORDER BY k.created_at;
```

### 3.3 Ubah Cabang Akses Akun

Untuk pindah cabang, gunakan UUID cabang aktif. Jika cabang tidak ditemukan, query menghasilkan nol baris dan cakupan akun tetap sama.

```sql
UPDATE public.kds_authorized_users k
SET store_id = s.id, store_ids = NULL, updated_at = now()
FROM public.stores s
WHERE k.user_id = '<AUTH_USER_UUID>'::uuid
  AND s.id = '<STORE_UUID>'::uuid
  AND s.active
RETURNING k.user_id, k.store_id, k.active;
```

Untuk memberi akses ke semua cabang aktif, jalankan query ini secara terpisah.

```sql
UPDATE public.kds_authorized_users k
SET store_id = NULL, store_ids = NULL, updated_at = now()
WHERE k.user_id = '<AUTH_USER_UUID>'::uuid
RETURNING k.user_id, k.store_id, k.active;
```

### 3.4 Nonaktifkan / Aktifkan Kembali Akses

Begitu perubahan `active = false` tersimpan, RLS menolak akses baris dan pengiriman event Realtime `INSERT` dan `UPDATE` berikutnya.

Untuk menonaktifkan akun, ganti UUID pada query berikut.

```sql
UPDATE public.kds_authorized_users
SET active = false, updated_at = now()
WHERE user_id = '<AUTH_USER_UUID>'::uuid
RETURNING user_id, store_id, active;
```

Untuk mengaktifkan kembali akun, periksa cakupan cabangnya melalui bagian **3.2**, lalu jalankan query ini.

```sql
UPDATE public.kds_authorized_users
SET active = true, updated_at = now()
WHERE user_id = '<AUTH_USER_UUID>'::uuid
RETURNING user_id, store_id, active;
```

### 3.5 Hapus Akun Permanen
1. Hapus akun dari allowlist di SQL Editor dengan UUID akun yang benar.
   ```sql
   DELETE FROM public.kds_authorized_users
   WHERE user_id = '<AUTH_USER_UUID>'::uuid
   RETURNING user_id;
   ```
2. Hapus akun login di **Authentication → Users** (klik menu `⋮` → **Delete user**).

### 3.6 Manajemen Cepat via UI (Tanpa SQL) & Prosedur Darurat
- **Edit cepat:** Buka **Supabase Dashboard → Table Editor → `kds_authorized_users`** untuk mengubah `active` atau `label`. Untuk mengubah cakupan cabang, gunakan query di bagian **3.3**.
- **Jika tablet dapur hilang / pergantian staff:**
  1. Segera ubah `active = false` pada baris user terkait di `kds_authorized_users`.
  2. Hapus user atau ganti password di **Authentication → Users**.
  3. Buat akun baru dan daftarkan ulang sesuai langkah **3.1**.
