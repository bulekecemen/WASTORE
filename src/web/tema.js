/* global document, matchMedia */
// Dijalankan sebelum halaman digambar supaya mode gelap tidak berkedip putih.
{
  const simpanan = (kunci) => {
    try {
      return localStorage.getItem(kunci) || '';
    } catch {
      // Penyimpanan browser dimatikan.
      return '';
    }
  };
  const { dataset } = document.documentElement;
  dataset.tema = simpanan('tema') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'gelap' : 'terang');
  // Pilihan pengguna didahulukan. Bila perangkatnya meminta sedikit gerak, hanya maskot yang bergerak singkat.
  dataset.efek = simpanan('efek') || (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'lembut' : 'hidup');
}
