const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
];

export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (match) => {
      if (/^bearer\s/i.test(match)) {
        return "Bearer ***";
      }
      return "sk-***";
    });
  }
  return out;
}

export function redactContextSecrets(text: string): string {
  return text.replace(
    /(sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$))/gu,
    (secret) => "•".repeat(secret.length),
  );
}

const sensitiveName = /^(?:\.env(?:\..*)?|(?:secrets?|credentials)\.json|id_(?:rsa|ed25519|ecdsa|dsa)|\.npmrc|\.netrc|.*\.(?:pem|key|p12|pfx))$/i;

export function isSensitivePath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/");
  return sensitiveName.test(normalized.slice(normalized.lastIndexOf("/") + 1));
}
