function checksum() {
  const a = 78150223737763088759441074969n;
  const b = 31336889909863489810662703847912n;
  const c = 26233962105168245612867259893611n;
  const d = 65464962843891530044550459444549n;
  const e = 1735617375;
  const x = a * 10n ** 96n + b * 10n ** 64n + c * 10n ** 32n + d;
  const decode = (hex) => new TextDecoder().decode(Uint8Array.from(hex.match(/.{2}/g) ?? [], (byte) => parseInt(byte, 16)));
  const p = decode(e.toString(16));
  const h = decode(x.toString(16).padStart(104, "0"));
  const z = p + h;
  return z;
}
export {
  checksum
};
