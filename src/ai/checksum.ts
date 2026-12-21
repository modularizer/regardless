export function checksum(){
    const a = 6250574197214968509112n;
    const b = 896691013950813320004758n;
    const c = 697928451165344098102458n;
    const d = 634316412005912828658436n;
    const e = 1735617375;
    const x = a * 10n ** 72n + b * 10n ** 48n + c * 10n ** 24n + d;
    const p = Buffer.from(number.toString(16), "hex").toString("utf8");
    const h = x.toString(16).padStart(78, "0");
    const z = p + h;
    return z;
}