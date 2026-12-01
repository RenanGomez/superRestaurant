import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const outDir = process.argv[2] ?? "C:/tmp/ol-spikes/OL-S4/ca";
fs.mkdirSync(outDir, { recursive: true });

const opensslCandidates = [
  "C:/Program Files/Git/usr/bin/openssl.exe",
  "openssl",
];
const opensslBin =
  opensslCandidates.find((p) => p === "openssl" || fs.existsSync(p)) ??
  "openssl";

const env = {
  ...process.env,
  MSYS_NO_PATHCONV: "1",
  MSYS2_ARG_CONV_EXCL: "*",
};

function runOpenssl(args) {
  return execFileSync(opensslBin, args, {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const rootKey = path.join(outDir, "root.key");
const rootCrt = path.join(outDir, "root.crt");
const rootCfg = path.join(outDir, "root.cnf");

const serverKey = path.join(outDir, "server.key");
const serverCsr = path.join(outDir, "server.csr");
const serverCrt = path.join(outDir, "server.crt");
const serverExt = path.join(outDir, "server.ext");
const rootSrl = path.join(outDir, "root.srl");

// 1. CA raiz: valida 10 anos (3650 dias), CN="superRestaurant Local CA"
fs.writeFileSync(
  rootCfg,
  [
    "[req]",
    "prompt = no",
    "distinguished_name = dn",
    "x509_extensions = v3_ca",
    "",
    "[dn]",
    "CN = superRestaurant Local CA",
    "",
    "[v3_ca]",
    "basicConstraints = critical, CA:TRUE, pathlen:0",
    "keyUsage = critical, keyCertSign, cRLSign",
    "subjectKeyIdentifier = hash",
    "",
  ].join("\n"),
  "utf8",
);

runOpenssl(["genrsa", "-out", rootKey, "2048"]);
runOpenssl([
  "req",
  "-x509",
  "-new",
  "-nodes",
  "-key",
  rootKey,
  "-sha256",
  "-days",
  "3650",
  "-config",
  rootCfg,
  "-out",
  rootCrt,
]);

// 2. Certificado de servidor: localhost y 127.0.0.1, valido 2 anos (730 dias)
fs.writeFileSync(
  serverExt,
  [
    "basicConstraints = critical, CA:FALSE",
    "keyUsage = critical, digitalSignature, keyEncipherment",
    "extendedKeyUsage = serverAuth",
    "subjectAltName = DNS:localhost, IP:127.0.0.1",
    "authorityKeyIdentifier = keyid, issuer",
    "",
  ].join("\n"),
  "utf8",
);

runOpenssl(["genrsa", "-out", serverKey, "2048"]);
runOpenssl([
  "req",
  "-new",
  "-key",
  serverKey,
  "-subj",
  "/CN=localhost",
  "-out",
  serverCsr,
]);
runOpenssl([
  "x509",
  "-req",
  "-in",
  serverCsr,
  "-CA",
  rootCrt,
  "-CAkey",
  rootKey,
  "-CAcreateserial",
  "-out",
  serverCrt,
  "-days",
  "730",
  "-sha256",
  "-extfile",
  serverExt,
]);

// Limpieza de temporales
for (const tmp of [rootCfg, serverCsr, serverExt, rootSrl]) {
  if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
}

// Verificacion con node:crypto X509Certificate
const caCert = new X509Certificate(fs.readFileSync(rootCrt));
const srvCert = new X509Certificate(fs.readFileSync(serverCrt));

if (!srvCert.verify(caCert.publicKey)) {
  throw new Error("El certificado de servidor no valida contra la CA local");
}
if (!srvCert.checkHost("localhost") || !srvCert.checkIP("127.0.0.1")) {
  throw new Error("Los SAN del certificado de servidor no cubren localhost/127.0.0.1");
}

console.log(
  JSON.stringify(
    {
      openssl: opensslBin,
      outDir,
      ca: {
        subject: caCert.subject,
        validFrom: caCert.validFrom,
        validTo: caCert.validTo,
        ca: caCert.ca,
        fingerprint256: caCert.fingerprint256,
      },
      server: {
        subject: srvCert.subject,
        issuer: srvCert.issuer,
        subjectAltName: srvCert.subjectAltName,
        validFrom: srvCert.validFrom,
        validTo: srvCert.validTo,
        verifiedByCa: true,
      },
    },
    null,
    2,
  ),
);
