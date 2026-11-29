/**
 * jecc.js
 * @author Cak Sup
 * @created 2026-11-27 05:16
 * @description
 */

export class JecCrypto {
  static generateSecretKey(length = 32) {
    const charset = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
    const randomValues = crypto.getRandomValues(new Uint8Array(length));
    let key = "";
    for (let i = 0; i < length; i++) {
      key += charset[randomValues[i] % charset.length];
    }
    return key;
  }

  static async _deriveKey(secretKey, usages) {
    const enc = new TextEncoder();
    const keyHash = await crypto.subtle.digest("SHA-256", enc.encode(secretKey));
    return await crypto.subtle.importKey(
      "raw",
      keyHash,
      { name: "AES-GCM" },
      false,
      usages
    );
  }

  static async encryptBytesToJec(arrayBuffer, secretKey) {
    const cryptoKey = await this._deriveKey(secretKey, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));

    const encryptedData = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, tagLength: 128 },
      cryptoKey,
      arrayBuffer
    );

    const output = new Uint8Array(iv.length + encryptedData.byteLength);
    output.set(iv, 0);
    output.set(new Uint8Array(encryptedData), iv.length);
    return output;
  }

  static async decryptJecToBytes(encryptedBuffer, secretKey) {
    if (!encryptedBuffer || encryptedBuffer.byteLength < 28) {
      throw new Error("File .jec rusak atau tidak valid.");
    }

    const iv = new Uint8Array(encryptedBuffer.slice(0, 12));
    const ciphertext = encryptedBuffer.slice(12);
    const cryptoKey = await this._deriveKey(secretKey, ["decrypt"]);

    return await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, tagLength: 128 },
      cryptoKey,
      ciphertext
    );
  }

  static async encryptJsonToBase64(dataObject, secretKey) {
    const jsonString = JSON.stringify(dataObject);
    const encodedBytes = new TextEncoder().encode(jsonString);
    const jecBytes = await this.encryptBytesToJec(encodedBytes.buffer, secretKey);

    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < jecBytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, jecBytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  static async decryptBase64ToJson(base64String, secretKey) {
    const binary = atob(base64String);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const decryptedBuffer = await this.decryptJecToBytes(bytes.buffer, secretKey);
    const jsonString = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(jsonString);
  }

  static detectMimeType(buffer) {
    const view = new Uint8Array(buffer.slice(0, 16));

    // WebP
    if (
      view[0] === 0x52 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x46 &&
      view[8] === 0x57 && view[9] === 0x45 && view[10] === 0x42 && view[11] === 0x50
    ) return "image/webp";

    // PNG
    if (view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e && view[3] === 0x47) {
      return "image/png";
    }

    // JPEG
    if (view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff) {
      return "image/jpeg";
    }

    // GIF
    if (view[0] === 0x47 && view[1] === 0x49 && view[2] === 0x46 && view[3] === 0x38) {
      return "image/gif";
    }

    // PDF
    if (view[0] === 0x25 && view[1] === 0x50 && view[2] === 0x44 && view[3] === 0x46) {
      return "application/pdf";
    }

    // MP3
    if (
      (view[0] === 0x49 && view[1] === 0x44 && view[2] === 0x33) ||
      (view[0] === 0xff && (view[1] & 0xe0) === 0xe0)
    ) return "audio/mpeg";

    // OGG
    if (view[0] === 0x4f && view[1] === 0x67 && view[2] === 0x67 && view[3] === 0x53) {
      return "audio/ogg";
    }

    return "application/octet-stream";
  }

  static async fetchAndDecryptToBlobUrl(url, secretKey) {
    const fetchUrl = url.includes("?") ? `${url}&v=${Date.now()}` : `${url}?v=${Date.now()}`;
    const response = await fetch(fetchUrl);
    if (!response.ok) {
      throw new Error(`Gagal mengunduh aset (${response.status})`);
    }

    const encryptedBuffer = await response.arrayBuffer();
    const decryptedBuffer = await this.decryptJecToBytes(encryptedBuffer, secretKey);
    const mimeType = this.detectMimeType(decryptedBuffer);
    const blob = new Blob([decryptedBuffer], { type: mimeType });

    return {
      blobUrl: URL.createObjectURL(blob),
      mimeType
    };
  }
}
