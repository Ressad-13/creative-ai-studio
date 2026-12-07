# Self-hosted S3-compatible storage (research for owner decision D1)

Status: research note, 2026-12-07. Not a decision. Owner decision D1 (2026-12-07): keep
local storage now, study self-hosted S3-compatible options for later, no paid cloud
provider. Nothing in this note is implemented.

## How the sources were read

The network policy of this environment blocked most project websites (min.io,
garagehq.deuxfleurs.fr, seaweedfs.com, docs.ceph.com, zenko.io: DNS refused by the
session's egress policy). Every license and feature statement below was therefore read
from the projects' own official source repositories, cloned with git on 2026-12-07
(commit and date given), which is the primary source for a license. Website-only facts
(prices, "AIStor Free" terms) could not be read and are marked as such.

| Project | Repository read (2026-12-07) | Commit, date |
|---|---|---|
| MinIO | https://github.com/minio/minio (LICENSE, README.md) | 7aac2a2, 2026-02-12 |
| SeaweedFS | https://github.com/seaweedfs/seaweedfs (LICENSE, README.md, weed/s3api) | d0504ed, 2026-12-07 (version constant 4.56) |
| Garage | https://github.com/deuxfleurs-org/garage (LICENSE, doc/book/reference-manual/s3-compatibility.md, src/garage/Cargo.toml) | d77b9e3, 2026-11-30 (version 2.6.0) |
| Ceph RGW | https://github.com/ceph/ceph (COPYING, doc/radosgw/s3.rst) | eaf0ce0, 2026-12-07 |
| Zenko CloudServer | https://github.com/scality/cloudserver (LICENSE, README.md, package.json) | fc625f4, 2026-12-04 (version 9.6.3) |
| RustFS | https://github.com/rustfs/rustfs (LICENSE, README.md) | e92abff, 2026-12-07 |

Pages that could not be read: https://min.io/download and https://min.io/pricing
(AIStor Free and Enterprise terms), https://garagehq.deuxfleurs.fr/ ,
https://docs.ceph.com/en/latest/radosgw/s3/ (the same document was read from the
repository), https://www.zenko.io/cloudserver/ , https://seaweedfs.com/ .

## What our storage interface needs

backend/app/services/storage.py (Storage ABC): append at offset, put, read_range, open,
size, exists, delete, delete_prefix; plus HMAC-signed URLs issued by the API itself.
An S3 backend would map them to:

* resumable chunked upload (append at offset): S3 has no append; use a **multipart
  upload** (CreateMultipartUpload, UploadPart, ListParts to resume,
  CompleteMultipartUpload, AbortMultipartUpload). Parts must be at least 5 MiB except
  the last (AWS rule followed by compatible servers), so the API's chunk_size (8 MiB
  today) must be enforced for every chunk but the last, or the backend must buffer.
* ranged download (read_range, GET /file with Range): **GET Object with Range**.
* direct transfers without the API in the data path (optional, later): **presigned
  URLs** (SigV4 query signing) for PUT of a part and GET with Range.
* delete_prefix: ListObjectsV2 + DeleteObjects.
* a Python S3 client: boto3/botocore (Apache-2.0) would be a new dependency (needs the
  coordinator's approval); a small SigV4 signer on the standard library is possible but
  is security-sensitive code to test thoroughly.

## Candidates

| | License (read in the repository) | Distribution model observed | Multipart | Range GET | Presigned URLs | Operations burden |
|---|---|---|---|---|---|---|
| MinIO (community) | AGPL-3.0 | README: "THIS REPOSITORY IS NO LONGER MAINTAINED"; "The MinIO community edition is now distributed as source code only. We will no longer provide pre-compiled binary releases"; legacy binaries "will not receive updates". The README points to "AIStor Free" (free license, terms not readable here) and "AIStor Enterprise" (commercial). | yes | yes | yes | low to run, but no maintained community release: we would build and patch it ourselves |
| SeaweedFS | Apache-2.0 | Active (commit of the day); binary releases on GitHub; an "Enterprise Edition" with extra features is sold separately (README section "Enterprise"); the open-source edition stays Apache-2.0. | yes (weed/s3api/filer_multipart.go and tests) | yes (Range handling in s3api_object_handlers.go) | yes (presigned auth code and tests in weed/s3api); README: `weed mini` "is fine for single-node production, such as an S3 gateway that issues presigned URLs" | low for one node (`weed mini`: master, volume, filer and S3 in one process); more components (master, volume, filer) when it grows |
| Garage | AGPL-3.0 | Active (Deuxfleurs association), official binaries and Docker images, version 2.6.0 | yes (all multipart endpoints "Implemented" in its compatibility table, including ListParts and UploadPartCopy) | yes (GetObject implemented) | yes ("Presigned URLs ✅ Implemented") | low: single Rust binary, designed for small geo-distributed clusters; no bucket versioning, SigV2 missing (SigV4 is what we would use) |
| Ceph RGW | LGPL-2.1 or LGPL-3 (COPYING, with some BSD/MIT files) | Active, mature, packaged by Linux distributions | "Multipart Uploads: Supported" | "Get Object: Supported" | "Presigned URLs: Supported" | high: a Ceph cluster (monitors, OSDs, RGW); justified only at large scale |
| Zenko CloudServer | Apache-2.0 | Active (Scality), Node.js, Docker image; positioned in its README as an S3 API front end, useful for CI and local emulation, with pluggable backends | yes (S3 API) | yes | yes | low for tests; for production it is a gateway in front of another data backend |
| RustFS | Apache-2.0 | Active; README presents it as an Apache-2.0 alternative to MinIO; still versioned 1.0.0-beta.x in its README | claims S3 compatibility (not verified in this note) | not verified | not verified | unknown maturity (beta) |

### License consequences for us (not legal advice)

* We would **run** the storage server, not distribute it. GPL obligations are triggered
  by distribution; the **AGPL-3.0** adds an obligation to offer the source of a
  **modified** version to users interacting with it over a network. Running unmodified
  Garage or MinIO behind our API does not oblige us to publish our own code (our
  application only talks S3 to it, it is not a derivative work), but any patch we make
  to the server must be published to its users. Shipping the server inside an image we
  give to customers would be distribution.
* Apache-2.0 (SeaweedFS, CloudServer, RustFS) has no such obligation; it requires
  keeping notices when redistributing.
* LGPL (Ceph) is only relevant if we redistribute Ceph binaries.

## Recommendation for later (phase with object storage)

1. Keep LocalStorage now (D1). Make the next storage work S3-ready without a server:
   define the multipart mapping above and enforce chunk_size >= 5 MiB except the last
   chunk in the API contract.
2. First candidate: **SeaweedFS** (Apache-2.0, active, single-process `weed mini` for one
   node, multipart, Range and presigned URLs present in its S3 code). Second:
   **Garage** (AGPL-3.0, simple to operate, complete multipart and presigned support,
   documented compatibility table); acceptable because we would only run it unmodified.
3. Avoid building on the MinIO community edition: the repository is no longer
   maintained and ships no binaries; the free "AIStor Free" license could not be read
   here and would need its own review.
4. Ceph RGW only if storage grows to many disks or servers; CloudServer is useful as a
   CI emulator rather than as primary storage.
5. Before choosing: run the backend's storage contract tests against the candidate in
   a local container (multipart resume after interruption, Range GET, presigned PUT and
   GET, delete_prefix), measure memory use on the target machine, and check backups
   (both SeaweedFS and Garage replicate data, neither replaces an off-site backup).
