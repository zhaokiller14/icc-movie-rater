// QR codes at the entrance link to https://<site>/?c=ABC123.
// These helpers read that code (also accepted inside the hash: /#/?c=ABC123)
// and remove it from the address bar so it isn't left visible or shared.
//
// The code is captured when this module loads, before the hash router starts:
// the router's first navigation rewrites the URL and drops "?c=...".

const CODE_PATTERN = /^[A-Z0-9]{6}$/;

function parseCode(): string | null {
  const fromSearch = new URLSearchParams(window.location.search).get('c');
  const hashQuery = window.location.hash.split('?')[1] ?? '';
  const fromHash = new URLSearchParams(hashQuery).get('c');
  const code = (fromSearch ?? fromHash ?? '').trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

let pendingCode: string | null = parseCode();

/** The code from the QR link this page was opened with, if not used yet. */
export function readQrCode(): string | null {
  return pendingCode ?? parseCode();
}

/** Marks the QR code as used and removes it from the address bar. */
export function clearQrCodeFromUrl(): void {
  pendingCode = null;
  history.replaceState(history.state, '', window.location.pathname + '#/');
}
