// Unit tests for src/services/media/sha256.ts: the incremental SHA-256 and
// both file hashing paths (crypto.subtle and sliced) against node:crypto.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const { Sha256, sha256OfBlob, toHex } = await import("../../src/services/media/sha256.ts");

const reference = (bytes) => createHash("sha256").update(bytes).digest("hex");

describe("Sha256 (incremental)", () => {
  it("matches the FIPS 180-4 test vectors", () => {
    assert.equal(toHex(new Sha256().digest()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert.equal(
      toHex(new Sha256().update(new TextEncoder().encode("abc")).digest()),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      toHex(new Sha256().update(new TextEncoder().encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).digest()),
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("gives the same digest whatever the update boundaries (padding edge sizes included)", () => {
    for (const size of [1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 1000, 70_001]) {
      const bytes = randomBytes(size);
      const expected = reference(bytes);
      assert.equal(toHex(new Sha256().update(bytes).digest()), expected, `one update, ${size} bytes`);
      for (const step of [1, 3, 64, 100]) {
        const hash = new Sha256();
        for (let offset = 0; offset < size; offset += step) hash.update(bytes.subarray(offset, offset + step));
        assert.equal(toHex(hash.digest()), expected, `${size} bytes in steps of ${step}`);
      }
    }
  });

  it("refuses to be used after the digest", () => {
    const hash = new Sha256();
    hash.digest();
    assert.throws(() => hash.update(new Uint8Array(1)));
    assert.throws(() => hash.digest());
  });
});

describe("sha256OfBlob", () => {
  it("hashes small files with crypto.subtle in one read", async () => {
    const bytes = randomBytes(10_000);
    const progress = [];
    const digest = await sha256OfBlob(new Blob([bytes]), { onProgress: (n) => progress.push(n) });
    assert.equal(digest, reference(bytes));
    assert.deepEqual(progress, [10_000]);
  });

  it("hashes files above the crypto.subtle limit in slices, with progress, never reading the whole file", async () => {
    const bytes = randomBytes(1_000_003);
    const blob = new Blob([bytes]);
    let wholeReads = 0;
    const originalArrayBuffer = blob.arrayBuffer.bind(blob);
    blob.arrayBuffer = () => {
      wholeReads += 1;
      return originalArrayBuffer();
    };
    const progress = [];
    const digest = await sha256OfBlob(blob, { subtleLimitBytes: 1000, sliceBytes: 65_536, onProgress: (n) => progress.push(n) });
    assert.equal(digest, reference(bytes));
    assert.equal(wholeReads, 0);
    assert.equal(progress.length, Math.ceil(1_000_003 / 65_536));
    assert.equal(progress.at(-1), 1_000_003);
  });

  it("uses the sliced path when crypto.subtle is unavailable", async () => {
    const bytes = randomBytes(5000);
    assert.equal(await sha256OfBlob(new Blob([bytes]), { subtle: null, sliceBytes: 777 }), reference(bytes));
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(sha256OfBlob(new Blob([randomBytes(100)]), { signal: controller.signal }));
  });
});
