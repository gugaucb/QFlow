#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const MAGIC = Buffer.from('QFLOWBK\0', 'ascii'); // 8 bytes
const FORMAT_VERSION = 1;
const KDF_ID_HKDF_SHA256 = 1;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + 1 + 1 + 2 + SALT_BYTES + IV_BYTES; // 40 bytes
const HKDF_INFO = Buffer.from('qflow-pg-backup-v1', 'utf8');
const MIN_BACKUP_KEY_BYTES = 32;

function requireBackupKey() {
  const raw = process.env.QFLOW_BACKUP_KEY;
  if (!raw || Buffer.byteLength(raw, 'utf8') < MIN_BACKUP_KEY_BYTES) {
    throw new Error(
      `QFLOW_BACKUP_KEY is required and must be at least ${MIN_BACKUP_KEY_BYTES} bytes.`,
    );
  }
  return Buffer.from(raw, 'utf8');
}

function deriveAesKey(masterKey, salt) {
  const derived = crypto.hkdfSync('sha256', masterKey, salt, HKDF_INFO, 32);
  return Buffer.from(derived);
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== 'encrypt' && command !== 'decrypt') {
    throw new Error(
      'Usage: backup-crypto.mjs <encrypt|decrypt> [--input <path>] --output <path> [--sha256-out <path>] [--sha256-file <path>]',
    );
  }

  let inputPath;
  let outputPath;
  let sha256OutPath;
  let sha256FilePath;

  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === '--input') {
      if (!value) throw new Error('Missing value for --input');
      inputPath = value;
      i += 1;
    } else if (flag === '--output') {
      if (!value) throw new Error('Missing value for --output');
      outputPath = value;
      i += 1;
    } else if (flag === '--sha256-out') {
      if (!value) throw new Error('Missing value for --sha256-out');
      sha256OutPath = value;
      i += 1;
    } else if (flag === '--sha256-file') {
      if (!value) throw new Error('Missing value for --sha256-file');
      sha256FilePath = value;
      i += 1;
    } else {
      throw new Error(`Unknown flag: ${flag}`);
    }
  }

  if (!outputPath) {
    throw new Error('--output is required');
  }

  return {
    command,
    inputPath,
    outputPath,
    sha256OutPath,
    sha256FilePath,
  };
}

async function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function encryptCommand(args) {
  const masterKey = requireBackupKey();
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);
  const aesKey = deriveAesKey(masterKey, salt);

  const header = Buffer.alloc(HEADER_BYTES);
  MAGIC.copy(header, 0);
  header.writeUInt8(FORMAT_VERSION, 8);
  header.writeUInt8(KDF_ID_HKDF_SHA256, 9);
  header.writeUInt16BE(0, 10);
  salt.copy(header, 12);
  iv.copy(header, 28);

  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(header);

  const outputDir = path.dirname(path.resolve(args.outputPath));
  await fsp.mkdir(outputDir, { recursive: true });
  const tempPath = path.join(
    outputDir,
    `.${path.basename(args.outputPath)}.tmp.${process.pid}`,
  );

  const outHash = crypto.createHash('sha256');
  outHash.update(header);

  let plaintextBytes = 0;
  let ciphertextBytes = 0;

  const outStream = fs.createWriteStream(tempPath, { mode: 0o600 });

  try {
    await new Promise((resolve, reject) => {
      outStream.once('error', reject);
      outStream.write(header, (err) => (err ? reject(err) : resolve()));
    });

    const inputStream = args.inputPath
      ? fs.createReadStream(args.inputPath)
      : process.stdin;

    const meterAndEncrypt = new Transform({
      transform(chunk, _encoding, callback) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        plaintextBytes += buf.length;
        try {
          const encryptedChunk = cipher.update(buf);
          if (encryptedChunk.length > 0) {
            ciphertextBytes += encryptedChunk.length;
            outHash.update(encryptedChunk);
            callback(null, encryptedChunk);
          } else {
            callback();
          }
        } catch (err) {
          callback(err);
        }
      },
      flush(callback) {
        try {
          const finalChunk = cipher.final();
          if (finalChunk.length > 0) {
            ciphertextBytes += finalChunk.length;
            outHash.update(finalChunk);
            this.push(finalChunk);
          }
          const authTag = cipher.getAuthTag();
          if (authTag.length !== AUTH_TAG_BYTES) {
            callback(new Error('Unexpected GCM auth tag length'));
            return;
          }
          outHash.update(authTag);
          this.push(authTag);
          callback();
        } catch (err) {
          callback(err);
        }
      },
    });

    await pipeline(inputStream, meterAndEncrypt, outStream);
    await fsp.rename(tempPath, args.outputPath);

    const sha256 = outHash.digest('hex');
    if (args.sha256OutPath) {
      await fsp.writeFile(
        args.sha256OutPath,
        `${sha256}  ${path.basename(args.outputPath)}\n`,
        { mode: 0o600 },
      );
    }

    console.log(
      JSON.stringify({
        format_version: FORMAT_VERSION,
        algorithm: 'AES-256-GCM',
        kdf: 'HKDF-SHA256',
        header_bytes: HEADER_BYTES,
        iv_bytes: IV_BYTES,
        auth_tag_bytes: AUTH_TAG_BYTES,
        plaintext_bytes: plaintextBytes,
        ciphertext_bytes: ciphertextBytes,
        total_bytes: HEADER_BYTES + ciphertextBytes + AUTH_TAG_BYTES,
        sha256,
        created_at: new Date().toISOString(),
      }),
    );
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function decryptCommand(args) {
  if (!args.inputPath) {
    throw new Error('--input is required for decrypt');
  }
  const masterKey = requireBackupKey();

  if (args.sha256FilePath) {
    const shaContent = await fsp.readFile(args.sha256FilePath, 'utf8');
    const expectedMatch = /^([0-9a-fA-F]{64})\b/.exec(shaContent.trim());
    if (!expectedMatch) {
      throw new Error(`Invalid SHA-256 checksum file: ${args.sha256FilePath}`);
    }
    const expectedHex = expectedMatch[1].toLowerCase();
    const actualHex = await computeFileSha256(args.inputPath);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(actualHex, 'hex');
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      throw new Error(
        'SHA-256 checksum verification failed: encrypted backup artifact may be corrupted or tampered.',
      );
    }
  }

  const stat = await fsp.stat(args.inputPath);
  const minSize = HEADER_BYTES + AUTH_TAG_BYTES;
  if (stat.size < minSize) {
    throw new Error(
      `Invalid encrypted backup size (${stat.size} bytes < minimum ${minSize} bytes).`,
    );
  }

  const fd = await fsp.open(args.inputPath, 'r');
  let header;
  let authTag;
  try {
    header = Buffer.alloc(HEADER_BYTES);
    const headerRead = await fd.read(header, 0, HEADER_BYTES, 0);
    if (headerRead.bytesRead !== HEADER_BYTES) {
      throw new Error('Failed to read backup header.');
    }

    authTag = Buffer.alloc(AUTH_TAG_BYTES);
    const tagRead = await fd.read(
      authTag,
      0,
      AUTH_TAG_BYTES,
      stat.size - AUTH_TAG_BYTES,
    );
    if (tagRead.bytesRead !== AUTH_TAG_BYTES) {
      throw new Error('Failed to read GCM auth tag.');
    }
  } finally {
    await fd.close();
  }

  if (!header.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Invalid backup magic bytes.');
  }
  const version = header.readUInt8(8);
  const kdfId = header.readUInt8(9);
  if (version !== FORMAT_VERSION) {
    throw new Error(`Unsupported backup format version: ${version}`);
  }
  if (kdfId !== KDF_ID_HKDF_SHA256) {
    throw new Error(`Unsupported backup KDF id: ${kdfId}`);
  }

  const salt = header.subarray(12, 28);
  const iv = header.subarray(28, 40);
  const aesKey = deriveAesKey(masterKey, salt);

  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAAD(header);
  decipher.setAuthTag(authTag);

  const outputDir = path.dirname(path.resolve(args.outputPath));
  await fsp.mkdir(outputDir, { recursive: true });
  const tempPath = path.join(
    outputDir,
    `.${path.basename(args.outputPath)}.tmp.${process.pid}`,
  );

  try {
    const ciphertextStart = HEADER_BYTES;
    const ciphertextEnd = stat.size - AUTH_TAG_BYTES - 1;
    const outStream = fs.createWriteStream(tempPath, { mode: 0o600 });

    if (ciphertextEnd < ciphertextStart) {
      const finalChunk = decipher.final();
      await fsp.writeFile(tempPath, finalChunk, { mode: 0o600 });
    } else {
      const cipherStream = fs.createReadStream(args.inputPath, {
        start: ciphertextStart,
        end: ciphertextEnd,
      });
      await pipeline(cipherStream, decipher, outStream);
    }

    await fsp.rename(tempPath, args.outputPath);
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `AES-256-GCM authentication failed (wrong QFLOW_BACKUP_KEY or tampered artifact): ${message}`,
    );
  }
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.command === 'encrypt') {
    await encryptCommand(args);
  } else {
    await decryptCommand(args);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
