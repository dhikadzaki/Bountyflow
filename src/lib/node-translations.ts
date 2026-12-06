import type { NodeDefinition } from "./types";

// Presentation only: IDs, command names, port types and parameter values stay intact.
const nodes: Record<string, [string, string]> = {
  start: ["Mulai", "Titik awal alur kerja. Setiap alur memiliki tepat satu simpul awal."],
  "target-input": ["Masukan Target", "Tentukan domain utama atau URL dasar. Nilainya digunakan untuk membentuk cakupan eksekusi."],
  "scope-guard": ["Penjaga Cakupan", "Menyaring target menggunakan daftar izin dan larangan cakupan."],
  condition: ["Kondisi", "Pisahkan nilai berdasarkan kondisi menjadi cabang benar dan salah."],
  merge: ["Gabung / Deduplikasi", "Gabungkan hingga empat aliran data dan hapus duplikat."],
  loop: ["Untuk Setiap Item", "Jalankan bagian alur hingga Akhir Perulangan untuk setiap item."],
  "loop-end": ["Akhir Perulangan", "Gabungkan hasil setiap iterasi menjadi satu daftar."],
  hitl: ["Persetujuan Manusia", "Jeda eksekusi dan tunggu persetujuan eksplisit sebelum melanjutkan."],
  output: ["Keluaran / Laporan", "Simpan salinan keluaran sebagai artefak laporan eksekusi."],
  subfinder: ["Subfinder", "Enumerasi subdomain secara pasif dari berbagai sumber."],
  amass: ["Amass", "Pemetaan permukaan serangan dengan mode aktif atau pasif."],
  "crt-sh": ["crt.sh", "Temukan domain melalui log transparansi sertifikat dengan pembatasan laju."],
  dnsx: ["dnsx", "Resolusi DNS untuk menyaring nama host yang tersedia."],
  httpx: ["httpx", "Periksa respons HTTP, kode status, judul, teknologi, dan pengalihan."],
  katana: ["Katana", "Penelusuran web dengan penguraian JavaScript dan pengaturan cakupan."],
  gau: ["gau", "Ambil URL yang dikenal dari Wayback, Common Crawl, dan OTX."],
  waybackurls: ["waybackurls", "Ambil URL historis dari Wayback Machine."],
  paramspider: ["ParamSpider", "Temukan URL historis yang memiliki parameter kueri."],
  linkfinder: ["LinkFinder", "Ekstrak endpoint dan indikasi rahasia dari JavaScript."],
  "secret-scanner": ["Pemindai Rahasia", "Cari pola kunci API, token, dan kunci privat menggunakan regex serta entropi."],
  "header-analyzer": ["Penganalisis Header", "Periksa konfigurasi CORS, kebocoran versi, dan header keamanan yang tidak ada."],
  "ip-extractor": ["Ekstraktor IP Internal", "Temukan alamat IP internal yang terungkap dalam isi respons."],
  "git-checker": ["Pemeriksa .git", "Periksa metadata Git yang terbuka dan validasi isinya."],
  "env-checker": ["Pemeriksa .env", "Periksa berkas lingkungan dan struktur KEY=VALUE."],
  "backup-checker": ["Pemeriksa Cadangan", "Periksa nama berkas cadangan umum beserta jenis kontennya."],
  "path-prober": ["Pemeriksa Jalur Khusus", "Periksa daftar jalur sensitif menggunakan validasi yang dapat diatur."],
  "soft404-baseline": ["Acuan Soft-404", "Ambil jalur acak pada setiap host sebagai acuan respons wildcard."],
  "diff-comparator": ["Pembanding Respons", "Bandingkan kandidat dengan acuan berdasarkan kemiripan isi, header, dan panjang respons."],
  "git-content-verifier": ["Verifikator Isi .git", "Validasi referensi HEAD dan struktur konfigurasi Git."],
  "secret-live-checker": ["Verifikator Rahasia", "Periksa format dan entropi kunci; pemeriksaan keaktifan bersifat opsional."],
  "ip-verifier": ["Verifikator IP Internal", "Bedakan alamat IP internal dari IP publik dan teks umum."],
  "scoring-engine": ["Mesin Penilaian", "Hitung skor berbobot. Kandidat di atas ambang masuk kategori terverifikasi."],
  nuclei: ["Nuclei", "Pemeriksaan kerentanan berbasis templat dengan hasil JSONL."],
  ffuf: ["ffuf", "Penemuan konten dengan penyaringan respons."],
  gobuster: ["Gobuster", "Penelusuran direktori dan berkas dengan filter status."],
  nmap: ["Nmap", "Penemuan port dan layanan pada host dalam cakupan."],
  sqlmap: ["sqlmap", "Konfirmasi kandidat injeksi SQL. Memerlukan persetujuan manusia."],
};

export function localizeNode(definition: NodeDefinition, locale: string, t: (text: string) => string): NodeDefinition {
  if (locale !== "id" || definition.custom) return definition;
  const translated = nodes[definition.type];
  return {
    ...definition,
    label: translated?.[0] ?? definition.label,
    description: translated?.[1] ?? definition.description,
    inputs: definition.inputs.map(port => ({ ...port, label: t(port.label) })),
    outputs: definition.outputs.map(port => ({ ...port, label: t(port.label) })),
    params: definition.params.map(param => ({ ...param, label: t(param.label), description: param.description ? t(param.description) : undefined })),
  };
}
