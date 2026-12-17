import crypto from 'node:crypto';

/**
 * Secrets this app has to keep in its bucket and read back (AES-256-GCM). The key comes from SESSION_SECRET, which only
 * the studio has: the site app can read the bucket, but not this. HKDF with a label of its own for each purpose, so no key
 * here is one that signs a session.
 */
export function createSecretBox({ sessionSecret, purpose }) {
  // Without a SESSION_SECRET (local development) the key lasts as long as the process.
  const key = Buffer.from(crypto.hkdfSync('sha256', sessionSecret || crypto.randomBytes(32), 'enterprise-vibes', purpose, 32));
  const aad = Buffer.from(purpose);
  return {
    seal(text) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad);
      const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return { v: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
    },
    /** The text, or null when it was sealed with another SESSION_SECRET, or changed. */
    open(sealed) {
      try {
        const tag = Buffer.from(sealed.tag, 'base64');
        if (sealed.v !== 1 || tag.length !== 16) return null;
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
        decipher.setAAD(aad);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    }
  };
}
