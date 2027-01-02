/** Operator dari awalan nomor HP, untuk menolak nomor yang tidak cocok dengan produknya sebelum dibayar. */
const AWALAN = {
  Telkomsel: ['0811', '0812', '0813', '0821', '0822', '0823', '0851', '0852', '0853'],
  Indosat: ['0814', '0815', '0816', '0855', '0856', '0857', '0858'],
  XL: ['0817', '0818', '0819', '0859', '0877', '0878', '0879'],
  Axis: ['0831', '0832', '0833', '0838'],
  Tri: ['0895', '0896', '0897', '0898', '0899'],
  Smartfren: ['0881', '0882', '0883', '0884', '0885', '0886', '0887', '0888', '0889']
};
const PRODUK = { Telkomsel: /telkomsel|simpati|kartu as|\bby\.?u\b/i, Indosat: /indosat|\bim3\b|mentari/i, XL: /\bxl\b/i, Axis: /\baxis\b/i, Tri: /\btri\b|\bthree\b/i, Smartfren: /smartfren/i };

export const operatorOf = (phone) => Object.keys(AWALAN).find((name) => AWALAN[name].includes(String(phone).slice(0, 4))) || '';
/** Operator sebuah produk, atau kosong bila namanya menyebut lebih dari satu atau tidak menyebut sama sekali. */
export function operatorOfProduct(text) {
  const found = Object.keys(PRODUK).filter((name) => PRODUK[name].test(text));
  return found.length === 1 ? found[0] : '';
}
