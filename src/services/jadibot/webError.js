/** Kesalahan yang pesannya aman ditampilkan ke pengunjung web. */
export class WebError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
