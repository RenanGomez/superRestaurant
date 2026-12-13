import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const PASSPHRASE = 'local-stack-only';

/**
 * Self-signed certificate for the local stack's stub Auth endpoint. Windows uses the user
 * certificate store (as before); Linux/macOS use `openssl`, so the same stack can run in CI.
 */
export function ensureTls() {
  const dir = resolve('.harness/state/tmp/local-stack/tls');
  const pfxPath = join(dir, 'local.pfx'), derPath = join(dir, 'local.cer'), caPemPath = join(dir, 'ca.pem');
  const passphrase = PASSPHRASE;
  mkdirSync(dir, { recursive: true });
  const certSource = existsSync(derPath) ? derPath : caPemPath;
  let valid = false;
  try {
    const cert = new X509Certificate(readFileSync(certSource));
    valid = existsSync(pfxPath) && existsSync(caPemPath)
      && new Date(cert.validTo).getTime() > Date.now() + 86400000
      && (cert.subjectAltName ?? '').includes('IP Address:127.0.0.1');
  } catch {}
  if (!valid) {
    if (process.platform === 'win32') generateWindowsTls(pfxPath, derPath);
    else generateOpenSslTls(dir, pfxPath);
  }
  const pem = certificatePem(derPath, caPemPath);
  writeFileSync(caPemPath, pem);
  return { pfxPath, passphrase, caPemPath, pem };
}

function generateWindowsTls(pfxPath, derPath) {
  const script = `$ErrorActionPreference='Stop'; $c=New-SelfSignedCertificate -Subject 'CN=127.0.0.1' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(30) -TextExtension @('2.5.29.17={text}IPAddress=127.0.0.1&DNS=localhost'); try { $p=ConvertTo-SecureString 'local-stack-only' -AsPlainText -Force; Export-PfxCertificate -Cert $c -FilePath $env:LOCAL_STACK_PFX -Password $p | Out-Null; Export-Certificate -Cert $c -FilePath $env:LOCAL_STACK_DER -Type CERT | Out-Null } finally { Remove-Item -LiteralPath $c.PSPath }`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: { ...process.env, LOCAL_STACK_PFX: pfxPath, LOCAL_STACK_DER: derPath } });
  if (result.status !== 0) throw new Error(`TLS generation failed: ${result.stderr || result.error?.message}`);
}

function generateOpenSslTls(dir, pfxPath) {
  const keyPath = join(dir, 'local.key'), certPath = join(dir, 'local.crt');
  runOpenSsl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath,
    '-days', '30', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost']);
  runOpenSsl(['pkcs12', '-export', '-out', pfxPath, '-inkey', keyPath, '-in', certPath, '-passout', `pass:${PASSPHRASE}`]);
  writeFileSync(join(dir, 'ca.pem'), readFileSync(certPath));
}

function runOpenSsl(args) {
  const result = spawnSync('openssl', args, { encoding: 'utf8' });
  if (result.status !== 0 || result.error !== undefined) {
    throw new Error(`TLS generation failed: ${result.stderr || result.error?.message || 'openssl'}`);
  }
}

function certificatePem(derPath, caPemPath) {
  if (!existsSync(derPath)) return readFileSync(caPemPath, 'utf8');
  const base64 = readFileSync(derPath).toString('base64');
  return `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
}
