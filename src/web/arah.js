/* global location */
// Alamat lama panel berbentuk /#/masuk. Diteruskan ke panel sebelum halaman depan digambar.
{
  const [, tujuan = ''] = location.hash.match(/^#\/(.+)/) || [];
  if (['harga', 'tanya'].includes(tujuan)) location.hash = `#${tujuan}`;
  else if (tujuan) location.replace(`/app${location.hash}`);
}
