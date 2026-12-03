import { chownSync, existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { join } from "node:path";

const certsDir = process.env.CERTS_DIR ?? "/certs";
const caKeyDir = process.env.CA_KEY_DIR ?? "/ca-key";
const srHost = process.env.SR_HOST ?? "superrestaurant.localhost";
const caValidityDays = 3_650;
const serverValidityDays = 825;

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derLength(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derSequence(...items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

function derBoolean(value) {
  return derTag(0x01, Buffer.from([value ? 0xff : 0x00]));
}

function derInteger(bytes) {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0 && (bytes[start + 1] & 0x80) === 0) start += 1;
  const sliced = bytes.subarray(start);
  const content = (sliced[0] & 0x80) !== 0 ? Buffer.concat([Buffer.from([0x00]), sliced]) : sliced;
  return derTag(0x02, content);
}

function derBitString(bytes, unusedBits) {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function derOctetString(bytes) {
  return derTag(0x04, bytes);
}

function derNull() {
  return Buffer.from([0x05, 0x00]);
}

function derOid(dotted) {
  const arcs = dotted.split(".").map((part) => Number.parseInt(part, 10));
  const encoded = [arcs[0] * 40 + arcs[1]];
  for (let index = 2; index < arcs.length; index += 1) {
    let value = arcs[index];
    const stack = [value & 0x7f];
    value >>>= 7;
    while (value > 0) {
      stack.unshift((value & 0x7f) | 0x80);
      value >>>= 7;
    }
    encoded.push(...stack);
  }
  return derTag(0x06, Buffer.from(encoded));
}

function derTime(date) {
  const year = date.getUTCFullYear();
  const pad2 = (value) => String(value).padStart(2, "0");
  const rest =
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    "Z";
  if (year >= 1950 && year <= 2049) {
    return derTag(0x17, Buffer.from(`${pad2(year % 100)}${rest}`, "ascii"));
  }
  return derTag(0x18, Buffer.from(`${String(year).padStart(4, "0")}${rest}`, "ascii"));
}

function derCommonName(name) {
  return derSequence(derSet(derSequence(derOid("2.5.4.3"), derTag(0x0c, Buffer.from(name, "utf8")))));
}

function derExtension(oid, critical, value) {
  const parts = [derOid(oid)];
  if (critical) parts.push(derBoolean(true));
  parts.push(derOctetString(value));
  return derSequence(...parts);
}

function derSan(hostnames) {
  const names = hostnames.map((host) => derTag(0x82, Buffer.from(host, "ascii")));
  names.push(derTag(0x87, Buffer.from([127, 0, 0, 1])));
  return derSequence(...names);
}

function buildCertificate({ issuer, subject, notBefore, notAfter, publicKey, extensions, signingKey }) {
  const serialBytes = randomBytes(16);
  serialBytes[0] = (serialBytes[0] & 0x7f) | 0x01;
  const algorithm = derSequence(derOid("1.2.840.113549.1.1.11"), derNull());
  const tbs = derSequence(
    derTag(0xa0, derInteger(Buffer.from([0x02]))),
    derInteger(serialBytes),
    algorithm,
    issuer,
    derSequence(derTime(notBefore), derTime(notAfter)),
    subject,
    publicKey,
    derTag(0xa3, derSequence(...extensions))
  );
  const signature = sign("sha256", tbs, signingKey);
  return derSequence(tbs, algorithm, derBitString(signature, 0));
}

function toPem(label, der) {
  const base64 = der.toString("base64");
  const lines = [];
  for (let index = 0; index < base64.length; index += 64) lines.push(base64.slice(index, index + 64));
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function writeFile(path, contents, mode, uid, gid) {
  writeFileSync(path, contents, { mode });
  chmodSync(path, mode);
  if (uid !== undefined) {
    try {
      chownSync(path, uid, gid);
    } catch {
      // Running without permission to chown is reported by the container logs.
    }
  }
}

function main() {
  const requiredFiles = ["root.crt", "postgres.crt", "postgres.key", "gateway.crt", "gateway.key"];
  if (requiredFiles.every((name) => existsSync(join(certsDir, name)))) {
    console.log("[certs] Certificados ya presentes; no se regeneran.");
    return;
  }

  mkdirSync(certsDir, { recursive: true });

  const now = Date.now();
  const notBefore = new Date(now - 5 * 60 * 1_000);
  const caNotAfter = new Date(now + caValidityDays * 86_400_000);
  const serverNotAfter = new Date(now + serverValidityDays * 86_400_000);

  const caKeys = generateKeyPairSync("rsa", {
    modulusLength: 2_048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" }
  });
  const caName = derCommonName("superRestaurant selfhost CA");
  const caSki = createHash("sha1").update(caKeys.publicKey).digest();
  const caCert = buildCertificate({
    issuer: caName,
    subject: caName,
    notBefore,
    notAfter: caNotAfter,
    publicKey: caKeys.publicKey,
    extensions: [
      derExtension("2.5.29.19", true, derSequence(derBoolean(true), derInteger(Buffer.from([0x00])))),
      derExtension("2.5.29.15", true, derBitString(Buffer.from([0x06]), 1)),
      derExtension("2.5.29.14", false, derOctetString(caSki))
    ],
    signingKey: caKeys.privateKey
  });

  const leaves = [
    { name: "postgres", cn: "postgres", hosts: ["postgres", "localhost"] },
    { name: "gateway", cn: srHost, hosts: [srHost, "caddy", "localhost"] }
  ];

  for (const leaf of leaves) {
    const keys = generateKeyPairSync("rsa", {
      modulusLength: 2_048,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" }
    });
    const subject = derCommonName(leaf.cn);
    const cert = buildCertificate({
      issuer: caName,
      subject,
      notBefore,
      notAfter: serverNotAfter,
      publicKey: keys.publicKey,
      extensions: [
        derExtension("2.5.29.19", true, derSequence()),
        derExtension("2.5.29.15", true, derBitString(Buffer.from([0xa0]), 5)),
        derExtension("2.5.29.37", false, derSequence(derOid("1.3.6.1.5.5.7.3.1"))),
        derExtension("2.5.29.17", false, derSan(leaf.hosts)),
        derExtension("2.5.29.35", false, derSequence(derTag(0x80, caSki)))
      ],
      signingKey: caKeys.privateKey
    });
    const uid = leaf.name === "postgres" ? 999 : undefined;
    writeFile(join(certsDir, `${leaf.name}.crt`), toPem("CERTIFICATE", cert), 0o644, uid, uid === undefined ? undefined : 999);
    writeFile(join(certsDir, `${leaf.name}.key`), keys.privateKey, 0o600, uid, uid === undefined ? undefined : 999);
  }

  writeFile(join(certsDir, "root.crt"), toPem("CERTIFICATE", caCert), 0o644);
  // La clave de la CA vive solo en su propio volumen (montado unicamente en el
  // servicio certs); ningun otro servicio la ve.
  mkdirSync(caKeyDir, { recursive: true });
  writeFile(join(caKeyDir, "root.key"), caKeys.privateKey, 0o600);
  console.log(`[certs] CA y certificados generados para ${srHost}.`);
}

main();
