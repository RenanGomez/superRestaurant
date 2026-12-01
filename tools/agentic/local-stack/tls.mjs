import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

export function ensureTls() {
  const dir = resolve('.harness/state/tmp/local-stack/tls');
  const pfxPath = join(dir, 'local.pfx'), derPath = join(dir, 'local.cer'), caPemPath = join(dir, 'ca.pem');
  const passphrase = 'local-stack-only';
  mkdirSync(dir, { recursive: true });
  let valid = false;
  try {
    const cert = new X509Certificate(readFileSync(derPath));
    valid = existsSync(pfxPath)
      && new Date(cert.validTo).getTime() > Date.now() + 86400000
      && (cert.subjectAltName ?? "").includes("IP Address:127.0.0.1");
  } catch {}
  if (!valid) {
    const script = `$ErrorActionPreference='Stop'; $c=New-SelfSignedCertificate -Subject 'CN=127.0.0.1' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(30) -TextExtension @('2.5.29.17={text}IPAddress=127.0.0.1&DNS=localhost'); try { $p=ConvertTo-SecureString 'local-stack-only' -AsPlainText -Force; Export-PfxCertificate -Cert $c -FilePath $env:LOCAL_STACK_PFX -Password $p | Out-Null; Export-Certificate -Cert $c -FilePath $env:LOCAL_STACK_DER -Type CERT | Out-Null } finally { Remove-Item -LiteralPath $c.PSPath }`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, env: { ...process.env, LOCAL_STACK_PFX: pfxPath, LOCAL_STACK_DER: derPath } });
    if (result.status !== 0) throw new Error(`TLS generation failed: ${result.stderr || result.error?.message}`);
  }
  const base64 = readFileSync(derPath).toString('base64');
  const pem = `-----BEGIN CERTIFICATE-----\n${base64.match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  writeFileSync(caPemPath, pem);
  return { pfxPath, passphrase, caPemPath, pem };
}
