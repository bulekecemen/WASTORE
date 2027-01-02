/* global document, matchMedia */
// Dijalankan sebelum halaman digambar supaya mode gelap tidak berkedip putih.
{
  let tema = '';
  try {
    tema = localStorage.getItem('tema') || '';
  } catch {
    // Penyimpanan browser dimatikan.
  }
  document.documentElement.dataset.tema = tema || (matchMedia('(prefers-color-scheme: dark)').matches ? 'gelap' : 'terang');
}
