export interface PosItem {
  nama_barang: string;
  kode_barang: string;
  kategori: string;
  banyak_barang: number;
  harga_jual: number;
  sub_total: number;
  jumlah_retur: number;
  is_retur: boolean;
}

export interface PosTransaction {
  data_transaksi: PosItem[];
  sub_total: number;
  grand_total: number;
  diskon?: number;
  nama_diskon?: string;
  pajak?: number;
  kode: string;
  no_struk: number | null;
  timestamp: string;
  tipe_pembayaran: string;
  nama_pelanggan?: string | null;
  no_meja?: string | null;
}

export interface PosListResponse {
  status: string;
  data: { listDataPenjualan: PosTransaction[] };
}

export interface PosRefreshResponse {
  status: string;
  data: {
    token: string;
    token_refresh: string;
  };
}
